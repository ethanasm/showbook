/**
 * Forwarded mail to a pending import.
 *
 * The same steps the Gmail scan runs per message
 * (`apps/web/app/api/gmail/scan/route.ts`): pre-LLM heuristic, dedup before
 * any Groq call, Groq extraction from the body, PDF attachment as the
 * fallback. The differences come from there being nobody on the other end:
 * - the result cannot be streamed to a review modal, so it is stored as a
 *   `pending` row in `email_imports` for the user to review later;
 * - the user who pays is looked up from the address, not a session;
 * - Gmail's forwarding-confirmation mail is caught and surfaced, since the
 *   user cannot read mail sent to this address.
 *
 * The raw message exists only in memory for the length of this call. Nothing
 * here logs or stores a subject, sender or body, and the recipient is never
 * logged either because its token is the address's only secret.
 */

import { createHash } from 'node:crypto';
import { and, desc, eq, gte, isNull, ne, or, sql } from 'drizzle-orm';
import {
  db as defaultDb,
  emailForwardingAddresses,
  emailImports,
  shows,
  type Database,
  type EmailImportTicket,
  type EmailUpdate,
} from '@showbook/db';
import { child, withTrace } from '@showbook/observability';
import { HEURISTIC_THRESHOLD, scoreEmailLikelyTicket } from '../email-heuristic';
import { extractShowFromPdfText, type ExtractedTicketInfo } from '../groq';
import { correctExtractedYear } from '../routers/enrichment';
import { extractPdfTextBounded } from '../pdf-extract';
import { savedShows } from '../saved-show-tickets';
import { cleanTime, matchTicket, twinOf, mergeTicket, type TicketFacts } from '../ticket-match';
import { getAccess } from '../access-policy';
import { accessPolicyOn } from '../billing/mode';
import { runForTarget } from '../cost-actor';
import { admitPassUse } from '../show-pass';
import { canUseApp } from '../subscription';
import { chargeExtraCall, chargeToUser } from './charge';
import { inboundEmailConfig, inboundEmailsPerDay, parseRecipientToken } from './config';
import { InboundRetryError, classifyLlmFailure, extractTicketFromEmail } from './extract';
import { unwrapForwardedEmail, type UnwrappedEmail } from './forwarded';
import { detectGmailForwardingConfirmation } from './gmail-confirmation';
import { checkUpdate, emailUpdatesOn, extractUpdateFromEmail, looksLikeUpdate } from './update';
import { parseInboundMime, type InboundPdf, type ParsedInboundEmail } from './mime';

const log = child({ component: 'api.inbound_email' });

export type InboundOutcome =
  /** No such address (or the feature is off). Accepted and dropped. */
  | 'unknown_recipient'
  /** This exact message was processed before. */
  | 'duplicate'
  /** The address has processed its daily cap of messages. */
  | 'daily_limit'
  /** The account has to subscribe first (subscription.ts). */
  | 'subscription_required'
  /** Reading it is part of Pro, or of a show pass for another show (access-policy.ts). */
  | 'pro_required'
  /** The user is out of LLM budget for today. */
  | 'llm_limit'
  | 'confirmation'
  | 'not_ticket'
  | 'pending'
  | 'merged'
  /** News about a show, not a ticket (`update.ts`). */
  | 'update'
  | 'failed';

export interface InboundResult {
  outcome: InboundOutcome;
  /**
   * Set when the message should bounce: the text goes back to the sender as
   * the SMTP rejection, so a person forwarding by hand learns why nothing
   * showed up. Never set for an unknown address, which must look accepted.
   */
  reject?: string;
}

export interface InboundDeps {
  db?: Database;
  /** Throws on a failed call; see `classifyLlmFailure`. */
  extractFromEmail?: (
    subject: string,
    body: string,
    from: string,
    date?: string,
  ) => Promise<ExtractedTicketInfo | null>;
  extractUpdate?: typeof extractUpdateFromEmail;
  extractFromPdfText?: typeof extractShowFromPdfText;
  pdfToText?: (bytes: Uint8Array) => Promise<string>;
  now?: () => Date;
}

// Attachments are untrusted: bound both size and time so a pathological PDF
// can't hold the request open. Shared with the enrichment upload paths.
async function defaultPdfToText(bytes: Uint8Array): Promise<string> {
  return extractPdfTextBounded(bytes);
}

/**
 * Messages being processed right now, per user. The daily cap counts rows,
 * and a row is only written once extraction is done, so without this a burst
 * of messages sent at the same moment would all pass the count. One process
 * serves the app, so a map is enough.
 */
const inFlight = new Map<string, number>();

function holdSlot(userId: string): () => void {
  inFlight.set(userId, (inFlight.get(userId) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (inFlight.get(userId) ?? 1) - 1;
    if (left > 0) inFlight.set(userId, left);
    else inFlight.delete(userId);
  };
}

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Message-ID when the message has one, else its bytes. */
export function inboundMessageKey(messageId: string | null, raw: Uint8Array): string {
  return messageId ? sha256(`id:${messageId}`) : sha256(raw);
}

/** The text both copies of an email share: a forward by hand gets new links, emphasis and line breaks. */
function words(value: string): string {
  return value
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\[image:[^\]\n]{0,200}\]/gi, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * What the message says, whoever sent it on: the mail server trying again, or
 * the person forwarding it by hand. So a message that couldn't be read is
 * found again, and only counts once against a free pass. The sender and the
 * date are left out: a mail app quotes them its own way, in the reader's time.
 */
export function inboundContentKey(email: Pick<UnwrappedEmail, 'subject' | 'body'>, pdfs: Pick<InboundPdf, 'bytes'>[]): string {
  return sha256(`content:${JSON.stringify([words(email.subject), words(email.body), ...pdfs.map((pdf) => sha256(pdf.bytes))])}`);
}

/**
 * A row's `message_key` is what the message says, then every delivery of it
 * the row stands for, joined by colons. A message that couldn't be parsed, and
 * every row from before 2027-01-02, has the delivery alone.
 */
const MAX_DELIVERIES = 20;
const keyHas = (key: string) => sql<boolean>`position(${key} in ${emailImports.messageKey}) > 0`;

function withDelivery(rowKey: string, messageKey: string): string {
  // The index takes no longer key.
  if (rowKey.includes(messageKey) || rowKey.split(':').length > MAX_DELIVERIES) return rowKey;
  return `${rowKey}:${messageKey}`;
}

/** How long one is listed. Services that send mail stop trying well before. */
export const UNREAD_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** It arrived and couldn't be read, and nothing has come of it yet. */
export const unreadEmail = () =>
  and(eq(emailImports.status, 'failed'), isNull(emailImports.resolvedAt), sql`position(':' in ${emailImports.messageKey}) > 0`);

function utcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** A real calendar day in `YYYY-MM-DD`, which is what a `date` column takes. */
export function isIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function usable(ticket: EmailImportTicket | null): ticket is EmailImportTicket {
  return Boolean(ticket && ticket.headliner && ticket.confidence !== 'low');
}

/** Whether a ticket is for this saved show. Without a date it can't be told. */
async function isForShow(db: Database, showId: string, ticket: Pick<TicketFacts, 'headliner' | 'production_name' | 'date'>): Promise<boolean> {
  const show = await db.query.shows.findFirst({
    where: eq(shows.id, showId),
    with: { showPerformers: { with: { performer: true } } },
  });
  if (!show?.date || !ticket.date) return false;
  if (ticket.date < show.date || ticket.date > (show.endDate ?? show.date)) return false;
  const names = [show.productionName, ...show.showPerformers.map((p) => p.performer.name)];
  const said = [ticket.headliner, ticket.production_name].map((name) => name?.toLowerCase().trim()).filter(Boolean);
  return names.some((name) => name && said.includes(name.toLowerCase().trim()));
}

async function extractFromPdfs(
  pdfs: InboundPdf[],
  deps: Required<Pick<InboundDeps, 'extractFromPdfText' | 'pdfToText'>>,
  userId: string,
): Promise<EmailImportTicket | null> {
  // One attachment, the first: a second Groq call per message is the ceiling.
  const pdf = pdfs[0];
  if (!pdf) return null;

  let text: string;
  try {
    text = await deps.pdfToText(pdf.bytes);
  } catch (err) {
    log.warn(
      { err, event: 'inbound_email.attachment.parse_failed', userId, bytes: pdf.bytes.byteLength },
      'Forwarded PDF could not be parsed',
    );
    return null;
  }
  if (!text) return null;

  try {
    return await deps.extractFromPdfText(text);
  } catch (err) {
    // A limit or an outage is the whole message's problem, not this
    // attachment's: let the caller bounce or ask for a retry.
    if (classifyLlmFailure(err) !== 'unreadable') throw err;
    // The error's name only: a parse error quotes the model's answer.
    log.warn(
      { event: 'inbound_email.attachment.llm_failed', userId, reason: errorName(err) },
      'Forwarded PDF extraction gave nothing usable',
    );
    return null;
  }
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown';
}

function errorStatus(err: unknown): number | undefined {
  const cause = (err as { underlyingCause?: { status?: unknown } } | null)?.underlyingCause;
  return typeof cause?.status === 'number' ? cause.status : undefined;
}

/**
 * Process one inbound message. Never throws for a bad message: every path
 * ends in an `InboundResult`. It throws when the database does, and
 * `InboundRetryError` when the LLM provider is down, so the caller can answer
 * 5xx and let the sending server deliver it again.
 */
export async function processInboundEmail(
  args: { recipient: string; raw: Uint8Array },
  deps: InboundDeps = {},
): Promise<InboundResult> {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());
  const startedAt = Date.now();

  const config = inboundEmailConfig();
  const token = config ? parseRecipientToken(args.recipient, config) : null;
  if (!token) return { outcome: 'unknown_recipient' };

  const [address] = await db
    .select({ userId: emailForwardingAddresses.userId })
    .from(emailForwardingAddresses)
    .where(eq(emailForwardingAddresses.token, token))
    .limit(1);
  if (!address) return { outcome: 'unknown_recipient' };
  const userId = address.userId;

  const slot: { release?: () => void } = {};
  try {
    return await processForUser({ ...args, userId, startedAt, slot }, { db, now, deps });
  } finally {
    slot.release?.();
  }
}

async function processForUser(
  args: {
    recipient: string;
    raw: Uint8Array;
    userId: string;
    startedAt: number;
    slot: { release?: () => void };
  },
  ctx: { db: Database; now: () => Date; deps: InboundDeps },
): Promise<InboundResult> {
  const { userId, startedAt } = args;
  const { db, now, deps } = ctx;

  let parsed: ParsedInboundEmail | null = null;
  try {
    parsed = await parseInboundMime(args.raw);
  } catch (err) {
    log.warn(
      { err, event: 'inbound_email.parse_failed', userId, bytes: args.raw.byteLength },
      'Forwarded message could not be parsed',
    );
  }
  const messageKey = inboundMessageKey(parsed?.messageId ?? null, args.raw);

  const finish = (outcome: InboundOutcome, extra: Record<string, unknown> = {}): InboundResult => {
    log.info(
      {
        event: 'inbound_email.processed',
        userId,
        outcome,
        bytes: args.raw.byteLength,
        durationMs: Date.now() - startedAt,
        ...extra,
      },
      'Forwarded message processed',
    );
    return { outcome };
  };

  const email = parsed && unwrapForwardedEmail(parsed);
  const contentKey = email && inboundContentKey(email, parsed!.pdfs);

  /** The rows of this delivery, and of anything that says the same. */
  const rowsLikeThis = async (on: Pick<Database, 'select'>) => {
    const rows = await on
      .select({ id: emailImports.id, key: emailImports.messageKey, status: emailImports.status, resolvedAt: emailImports.resolvedAt, receivedAt: emailImports.receivedAt })
      .from(emailImports)
      .where(and(eq(emailImports.userId, userId), or(keyHas(messageKey), contentKey ? keyHas(contentKey) : undefined)));
    const waits = (row: (typeof rows)[number]) => row.status === 'failed' && !row.resolvedAt && row.key.includes(':');
    return { rows, unread: rows.find(waits), handled: rows.some((row) => row.key.includes(messageKey) && !waits(row)) };
  };

  // Dedup before the cap and before any Groq call: a redelivery of a message
  // already handled costs one indexed lookup and nothing else.
  const before = await rowsLikeThis(db);
  /** The row of an earlier try that couldn't read it. This try fills it in. */
  const unread = before.unread;
  if (before.handled) return finish('duplicate');

  // No row, so forwarding it again after subscribing works.
  if (!(await canUseApp(db, userId))) {
    return {
      ...finish('subscription_required'),
      reject: 'This Showbook account needs a subscription before it can take tickets by email.',
    };
  }

  // Take a slot before counting, so messages arriving together see each
  // other. This can turn one away a moment early, never let one through late.
  args.slot.release = holdSlot(userId);
  const [{ count: receivedToday } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(emailImports)
    .where(
      and(
        eq(emailImports.userId, userId),
        gte(emailImports.receivedAt, utcMidnight(now())),
        // Counted when it first came.
        unread && ne(emailImports.id, unread.id),
      ),
    );
  if (receivedToday + (inFlight.get(userId) ?? 1) > inboundEmailsPerDay()) {
    return {
      ...finish('daily_limit'),
      reject: 'This Showbook address has reached its daily limit. Forward it again tomorrow.',
    };
  }

  /** One message of this person's is written at a time, so two copies of one email see each other's rows. */
  const inOrder = <T>(write: (tx: Parameters<Parameters<Database['transaction']>[0]>[0]) => Promise<T>): Promise<T> =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`email_imports:${userId}`}, 0))`);
      return write(tx);
    });
  const key = contentKey ? `${contentKey}:${messageKey}` : messageKey;

  type Row = (typeof before.rows)[number];
  /** The row another copy left while this one was being read. Dismissing the old entry isn't that: this copy is a new one. */
  const settledMeanwhile = (rows: Row[]) =>
    rows.find((row) => row.status !== 'dismissed' && (row.id === unread?.id || !before.rows.some((old) => old.id === row.id)));

  type Values = Pick<typeof emailImports.$inferInsert, 'status' | 'ticket' | 'update' | 'showId' | 'confirmation' | 'resolvedAt'>;
  /** Insert this message's row, or fill in the unread one. False when a concurrent delivery won. */
  const record = (values: Values): Promise<boolean> =>
    inOrder(async (tx) => {
      const current = await rowsLikeThis(tx);
      if (current.handled) return false;
      if (current.unread) {
        await tx
          .update(emailImports)
          .set({ messageKey: withDelivery(current.unread.key, messageKey), ...values })
          .where(eq(emailImports.id, current.unread.id));
        return true;
      }
      const filled = settledMeanwhile(current.rows);
      if (filled && filled.status !== 'not_ticket') {
        await tx.update(emailImports).set({ messageKey: withDelivery(filled.key, messageKey) }).where(eq(emailImports.id, filled.id));
        return false;
      }
      await tx.insert(emailImports).values({ userId, messageKey: key, receivedAt: now(), ...values });
      return true;
    });

  /** Shows the person that it came. */
  const keepUnread = () =>
    inOrder(async (tx) => {
      const current = await rowsLikeThis(tx);
      if (current.handled) return;
      const known = current.unread ?? settledMeanwhile(current.rows);
      if (known) {
        // One too old to be listed counts from today again.
        const old = known === current.unread && known.receivedAt.getTime() < now().getTime() - UNREAD_TTL_MS;
        await tx
          .update(emailImports)
          .set({ messageKey: withDelivery(known.key, messageKey), ...(old && { receivedAt: now() }) })
          .where(eq(emailImports.id, known.id));
        return;
      }
      await tx.insert(emailImports).values({ userId, messageKey: key, receivedAt: now(), status: 'failed' });
    });

  if (!parsed || !email || !contentKey) {
    // Nothing to show: it can't even be told whether someone meant to send it.
    await record({ status: 'failed', resolvedAt: now() });
    return finish('failed', { reason: 'parse' });
  }

  const confirmation = detectGmailForwardingConfirmation(parsed);
  if (confirmation) {
    const recorded = await record({ status: 'confirmation', confirmation });
    if (!recorded) return finish('duplicate');
    // Only the newest confirmation is worth showing: a second request to
    // Gmail invalidates the first code. Retire the older ones only now that
    // this one is stored, so a lost race cannot leave none.
    await db
      .update(emailImports)
      .set({ status: 'confirmation_done', confirmation: null, resolvedAt: now() })
      .where(
        and(
          eq(emailImports.userId, userId),
          eq(emailImports.status, 'confirmation'),
          ne(emailImports.messageKey, key),
        ),
      );
    return finish('confirmation');
  }

  const score = scoreEmailLikelyTicket({
    subject: email.subject,
    body: email.body,
    from: email.from,
  });
  const bodyLooksLikeTicket = score >= HEURISTIC_THRESHOLD;
  // A PDF keeps a low-scoring message alive ("tickets attached" and nothing
  // else), but the body is then not worth a Groq call of its own.
  const update = emailUpdatesOn() ? looksLikeUpdate(email) : 'no';
  if (!bodyLooksLikeTicket && parsed.pdfs.length === 0 && update === 'no') {
    const recorded = await record({ status: 'not_ticket' });
    return finish(recorded ? 'not_ticket' : 'duplicate', { reason: 'heuristic' });
  }

  // Before any AI reads it. No row, so it can be forwarded again after
  // upgrading.
  const access = accessPolicyOn() ? await getAccess(db, userId, now()) : null;
  const passShowId = access?.tier === 'pass' ? access.showId : null;
  if (access?.tier === 'free') {
    return { ...finish('pro_required'), reject: 'Reading tickets from email is part of Showbook Pro.' };
  }
  if (passShowId && !(await admitPassUse(db, userId, passShowId, 'email', contentKey))) {
    return {
      ...finish('pro_required', { reason: 'pass_limit' }),
      reject: 'Your free show pass has read all the emails it can. Showbook Pro reads the rest.',
    };
  }

  const extractFromEmail = deps.extractFromEmail ?? extractTicketFromEmail;
  const pdfDeps = {
    extractFromPdfText: deps.extractFromPdfText ?? extractShowFromPdfText,
    pdfToText: deps.pdfToText ?? defaultPdfToText,
  };

  const extractUpdate = deps.extractUpdate ?? extractUpdateFromEmail;

  const read: { ticket: EmailImportTicket | null; news: EmailUpdate | null } = { ticket: null, news: null };
  let usedPdf = false;
  /** Ruled out as a ticket: it says a show changed, whatever could be made of it. */
  let changed = false;
  /**
   * Each Groq call is a unit of the user's quota. The first is already
   * charged. A message gets two, for its text and a PDF, and one more for news.
   */
  let calls = 0;
  const mayCall = async (): Promise<boolean> => {
    if (calls === (update === 'no' ? 2 : 3)) return false;
    if (calls > 0) await chargeExtraCall(userId);
    calls += 1;
    return true;
  };
  /** An unusable answer is no answer; the next step may still find something. Anything else ends the message. */
  const readable = async <T>(read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch (err) {
      if (classifyLlmFailure(err) !== 'unreadable') throw err;
      log.warn(
        { event: 'inbound_email.extract_unreadable', userId, reason: errorName(err) },
        'Forwarded mail extraction gave nothing usable',
      );
      return null;
    }
  };
  const readUpdate = async () => {
    if (!(await mayCall())) return;
    const links = parsed.links();
    const answer = await readable(() => extractUpdate(email, links));
    read.news = answer && checkUpdate(answer, email, links);
    // Read as a ticket, a show that moved would be one for its new day.
    changed = answer ? answer.kind === 'change' : update === 'change';
  };
  const readTicket = async () => {
    let found: EmailImportTicket | null = null;
    if (bodyLooksLikeTicket && (await mayCall())) {
      found = await readable(() => extractFromEmail(email.subject, email.body, email.from, email.date ?? undefined));
    }
    if (!usable(found) && parsed.pdfs.length > 0 && (await mayCall())) {
      found = await extractFromPdfs(parsed.pdfs, pdfDeps, userId);
      usedPdf = usable(found);
    }
    read.ticket = usable(found) ? found : null;
  };
  try {
    await chargeToUser(userId, () => runForTarget({ showId: passShowId ?? undefined }, () =>
      withTrace(
        'inbound_email.extract',
        async () => {
          if (update === 'first' || update === 'change') await readUpdate();
          // A receipt can have a bag policy too, and then it is the ticket that matters.
          if (!changed && (!read.news || read.news.kind === 'info')) await readTicket();
          // It says the show changed and the model saw no news: which day the
          // ticket is for is for the person to say.
          if (read.ticket && update === 'change') read.ticket.date = null;
          if (read.ticket) read.news = null;
          else if (update === 'info') await readUpdate();
        },
        { userId, tags: ['inbound-email', 'llm'] },
      ),
    ));
  } catch (err) {
    const failure = classifyLlmFailure(err);
    if (failure === 'limit') {
      // No row: the message was not looked at, so forwarding it again
      // tomorrow must not be mistaken for a duplicate.
      return {
        ...finish('llm_limit'),
        reject: "Showbook can't read this today: a daily limit is used up. Forward it again tomorrow.",
      };
    }
    if (failure === 'retry') {
      // The provider is down or rate limited. The sending server delivers the
      // message again and it gets a real attempt then.
      await keepUnread();
      log.warn(
        {
          event: 'inbound_email.extract_retry',
          userId,
          reason: errorName(err),
          durationMs: Date.now() - startedAt,
        },
        'Forwarded mail could not be read right now; asking the sender to retry',
      );
      throw new InboundRetryError('LLM provider unavailable');
    }
    // Name and status only. A provider's 4xx can quote the model's answer
    // back (Groq's `failed_generation`), which is the email's content.
    log.error(
      { event: 'inbound_email.extract_failed', userId, reason: errorName(err), status: errorStatus(err) },
      'Forwarded mail extraction failed',
    );
    await keepUnread();
    return finish('failed', { reason: 'extract' });
  }

  // A pass reads mail for its own show. Anything else it turned up isn't kept.
  const notForPass = async (): Promise<InboundResult> => {
    const recorded = await record({ status: 'not_ticket' });
    return {
      ...finish(recorded ? 'pro_required' : 'duplicate', { reason: 'other_show' }),
      ...(recorded && { reject: 'Your free show pass only reads tickets for its own show.' }),
    };
  };

  const { ticket, news } = read;
  if (news) {
    if (passShowId && !(await isForShow(db, passShowId, news))) return notForPass();
    // Only which show it is about. Changing the show is for the person to say.
    const match = matchTicket({ ...news, seat: null }, await savedShows(db, userId, news.date ? [news.date] : []));
    const showId = match.kind === 'match' ? match.show.id : null;
    const recorded = await record({ status: 'update', update: news, showId });
    return finish(recorded ? 'update' : 'duplicate', {
      reason: news.kind,
      forwarded: email.forwarded,
      matched: showId !== null,
    });
  }
  if (!ticket) {
    const recorded = await record({ status: 'not_ticket' });
    return finish(recorded ? 'not_ticket' : 'duplicate', { reason: changed ? 'change_unread' : 'no_ticket_found' });
  }

  // Only when the original send date is known. A hand-forwarded message
  // carries today's date, which would drag an old show into this year.
  if (email.date) ticket.date = correctExtractedYear(ticket.date, email.date);
  // The model's date is free text until proven otherwise. Anything that is
  // not a real day is stored as unknown so it cannot break a date query.
  if (!isIsoDate(ticket.date)) ticket.date = null;
  ticket.time = cleanTime(ticket.time);

  if (passShowId && !(await isForShow(db, passShowId, ticket))) return notForPass();

  const pending = await db
    .select({ id: emailImports.id, ticket: emailImports.ticket })
    .from(emailImports)
    .where(and(eq(emailImports.userId, userId), eq(emailImports.status, 'pending')))
    .orderBy(desc(emailImports.receivedAt));
  const waiting = pending.flatMap((row) => (row.ticket ? [{ id: row.id, ticket: row.ticket }] : []));
  const twin = waiting[twinOf(ticket, waiting.map((row) => row.ticket))];
  if (twin) {
    await db
      .update(emailImports)
      .set({ ticket: mergeTicket(twin.ticket, ticket) })
      .where(eq(emailImports.id, twin.id));
    const recorded = await record({ status: 'merged' });
    return finish(recorded ? 'merged' : 'duplicate', { forwarded: email.forwarded, usedPdf });
  }

  const recorded = await record({ status: 'pending', ticket });
  return finish(recorded ? 'pending' : 'duplicate', { forwarded: email.forwarded, usedPdf });
}
