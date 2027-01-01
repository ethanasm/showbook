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
import { and, desc, eq, gte, ne, sql } from 'drizzle-orm';
import {
  db as defaultDb,
  emailForwardingAddresses,
  emailImports,
  shows,
  type Database,
  type EmailImportTicket,
} from '@showbook/db';
import { child, withTrace } from '@showbook/observability';
import { HEURISTIC_THRESHOLD, scoreEmailLikelyTicket } from '../email-heuristic';
import { extractShowFromPdfText, type ExtractedTicketInfo } from '../groq';
import { correctExtractedYear } from '../routers/enrichment';
import { extractPdfTextBounded } from '../pdf-extract';
import { cleanTime, fitTime, fitVenue, nameKey } from '../ticket-match';
import { getAccess } from '../access-policy';
import { accessPolicyOn } from '../billing/mode';
import { runForTarget } from '../cost-actor';
import { admitPassUse } from '../show-pass';
import { canUseApp } from '../subscription';
import { chargeExtraCall, chargeToUser } from './charge';
import { inboundEmailConfig, inboundEmailsPerDay, parseRecipientToken } from './config';
import { InboundRetryError, classifyLlmFailure, extractTicketFromEmail } from './extract';
import { unwrapForwardedEmail } from './forwarded';
import { detectGmailForwardingConfirmation } from './gmail-confirmation';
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

/**
 * Two emails about one show (the order confirmation, then "your tickets are
 * ready") should be one row to review. Same artist, the same full date, and
 * neither the venue nor the start says otherwise: next year's show and the
 * day's other showing stay apart. When one of them has no date, the venue has
 * to match, so an undated ticket does not swallow every later show by the
 * same artist.
 */
export function isSameShow(a: EmailImportTicket, b: EmailImportTicket): boolean {
  if (nameKey(a.headliner) !== nameKey(b.headliner)) return false;
  if (fitTime(cleanTime(a.time), cleanTime(b.time)) === 'no') return false;
  const venue = fitVenue(
    { name: a.venue_name, city: a.venue_city },
    { name: b.venue_name, city: b.venue_city },
  );
  return a.date && b.date ? a.date === b.date && venue !== 'no' : venue === 'yes';
}

/** Whether a ticket is for this saved show. Without a date it can't be told. */
async function isForShow(db: Database, showId: string, ticket: EmailImportTicket): Promise<boolean> {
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

/** Fill the gaps in `target` from `source`; never overwrites a value. */
export function mergeTicket(
  target: EmailImportTicket,
  source: EmailImportTicket,
): EmailImportTicket {
  return {
    ...target,
    production_name: target.production_name ?? source.production_name,
    venue_name: target.venue_name ?? source.venue_name,
    venue_city: target.venue_city ?? source.venue_city,
    venue_state: target.venue_state ?? source.venue_state,
    date: target.date ?? source.date,
    ...((target.time ?? source.time) && { time: target.time ?? source.time }),
    seat: target.seat ?? source.seat,
    price: target.price ?? source.price,
    ticket_count: target.ticket_count ?? source.ticket_count,
    kind_hint: target.kind_hint ?? source.kind_hint,
  };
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

  // Dedup before the cap and before any Groq call: a redelivery of a message
  // already handled costs one indexed lookup and nothing else.
  const [seen] = await db
    .select({ id: emailImports.id })
    .from(emailImports)
    .where(and(eq(emailImports.userId, userId), eq(emailImports.messageKey, messageKey)))
    .limit(1);
  if (seen) return finish('duplicate');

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
    .where(and(eq(emailImports.userId, userId), gte(emailImports.receivedAt, utcMidnight(now()))));
  if (receivedToday + (inFlight.get(userId) ?? 1) > inboundEmailsPerDay()) {
    return {
      ...finish('daily_limit'),
      reject: 'This Showbook address has reached its daily limit. Forward it again tomorrow.',
    };
  }

  /** Insert this message's row. False when a concurrent delivery won. */
  const record = async (
    values: Pick<typeof emailImports.$inferInsert, 'status' | 'ticket' | 'confirmation'>,
  ): Promise<boolean> => {
    const inserted = await db
      .insert(emailImports)
      .values({ userId, messageKey, receivedAt: now(), ...values })
      .onConflictDoNothing({ target: [emailImports.userId, emailImports.messageKey] })
      .returning({ id: emailImports.id });
    return inserted.length > 0;
  };

  if (!parsed) {
    await record({ status: 'failed' });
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
          ne(emailImports.messageKey, messageKey),
        ),
      );
    return finish('confirmation');
  }

  const email = unwrapForwardedEmail(parsed);
  const score = scoreEmailLikelyTicket({
    subject: email.subject,
    body: email.body,
    from: email.from,
  });
  const bodyLooksLikeTicket = score >= HEURISTIC_THRESHOLD;
  // A PDF keeps a low-scoring message alive ("tickets attached" and nothing
  // else), but the body is then not worth a Groq call of its own.
  if (!bodyLooksLikeTicket && parsed.pdfs.length === 0) {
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
  if (passShowId && !(await admitPassUse(db, userId, passShowId, 'email', messageKey))) {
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

  let ticket: EmailImportTicket | null = null;
  let usedPdf = false;
  try {
    ticket = await chargeToUser(userId, () => runForTarget({ showId: passShowId ?? undefined }, () =>
      withTrace(
        'inbound_email.extract',
        async () => {
          let found: EmailImportTicket | null = null;
          if (bodyLooksLikeTicket) {
            try {
              found = await extractFromEmail(
                email.subject,
                email.body,
                email.from,
                email.date ?? undefined,
              );
            } catch (err) {
              // An unusable answer is "no ticket in the body"; the PDF may
              // still have one. Anything else ends the message below.
              if (classifyLlmFailure(err) !== 'unreadable') throw err;
              log.warn(
                { event: 'inbound_email.extract_unreadable', userId, reason: errorName(err) },
                'Forwarded mail extraction gave nothing usable',
              );
            }
          }
          if (!usable(found) && parsed.pdfs.length > 0) {
            // A second Groq call is a second unit of the user's quota.
            if (bodyLooksLikeTicket) await chargeExtraCall(userId);
            found = await extractFromPdfs(parsed.pdfs, pdfDeps, userId);
            usedPdf = usable(found);
          }
          return usable(found) ? found : null;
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
      // The provider is down or rate limited. No row either: the sending
      // server delivers the message again and it gets a real attempt then.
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
    await record({ status: 'failed' });
    return finish('failed', { reason: 'extract' });
  }

  if (!ticket) {
    const recorded = await record({ status: 'not_ticket' });
    return finish(recorded ? 'not_ticket' : 'duplicate', { reason: 'no_ticket_found' });
  }

  // Only when the original send date is known. A hand-forwarded message
  // carries today's date, which would drag an old show into this year.
  if (email.date) ticket.date = correctExtractedYear(ticket.date, email.date);
  // The model's date is free text until proven otherwise. Anything that is
  // not a real day is stored as unknown so it cannot break a date query.
  if (!isIsoDate(ticket.date)) ticket.date = null;
  ticket.time = cleanTime(ticket.time);

  // A pass reads mail for its own show. Anything else it turned up isn't kept.
  if (passShowId && !(await isForShow(db, passShowId, ticket))) {
    const recorded = await record({ status: 'not_ticket' });
    return {
      ...finish(recorded ? 'pro_required' : 'duplicate', { reason: 'other_show' }),
      ...(recorded && { reject: 'Your free show pass only reads tickets for its own show.' }),
    };
  }

  const pending = await db
    .select({ id: emailImports.id, ticket: emailImports.ticket })
    .from(emailImports)
    .where(and(eq(emailImports.userId, userId), eq(emailImports.status, 'pending')))
    .orderBy(desc(emailImports.receivedAt));
  // Two that fit are a day's two showings, and this one doesn't say which.
  const twins = pending.filter((row) => row.ticket && isSameShow(row.ticket, ticket));
  const twin = twins.length === 1 ? twins[0] : undefined;
  if (twin?.ticket) {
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
