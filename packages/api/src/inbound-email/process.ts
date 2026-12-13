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
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import {
  db as defaultDb,
  emailForwardingAddresses,
  emailImports,
  type Database,
  type EmailImportTicket,
} from '@showbook/db';
import { child, withTrace } from '@showbook/observability';
import { HEURISTIC_THRESHOLD, scoreEmailLikelyTicket } from '../email-heuristic';
import { extractShowFromEmail, extractShowFromPdfText } from '../groq';
import { correctExtractedYear } from '../routers/enrichment';
import { chargeToUser, isDailyLimit } from './charge';
import { inboundEmailConfig, inboundEmailsPerDay, parseRecipientToken } from './config';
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
  extractFromEmail?: typeof extractShowFromEmail;
  extractFromPdfText?: typeof extractShowFromPdfText;
  pdfToText?: (bytes: Uint8Array) => Promise<string>;
  now?: () => Date;
}

async function defaultPdfToText(bytes: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(bytes);
  const result = await extractText(pdf, { mergePages: true });
  return result.text.trim();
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

const headlinerKey = (t: EmailImportTicket) => t.headliner.toLowerCase().trim();
const monthDay = (date: string) => date.slice(5);

/**
 * Two emails about one show (the order confirmation, then "your tickets are
 * ready") should be one row to review. Same rule as the Gmail scan's merge:
 * same headliner, and not two different days. A year that differs alone is
 * treated as the same show, since a wrong year is the usual extraction slip.
 */
export function isSameShow(a: EmailImportTicket, b: EmailImportTicket): boolean {
  if (headlinerKey(a) !== headlinerKey(b)) return false;
  if (!a.date || !b.date) return true;
  return monthDay(a.date) === monthDay(b.date);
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
    if (isDailyLimit(err)) throw err;
    log.warn(
      { err, event: 'inbound_email.attachment.llm_failed', userId },
      'Forwarded PDF extraction failed',
    );
    return null;
  }
}

/**
 * Process one inbound message. Never throws for a bad message: every path
 * ends in an `InboundResult`. It throws only when the database does, so the
 * caller can answer 5xx and let the sending server retry.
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

  const [{ count: receivedToday } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(emailImports)
    .where(and(eq(emailImports.userId, userId), gte(emailImports.receivedAt, utcMidnight(now()))));
  if (receivedToday >= inboundEmailsPerDay()) {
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
    // Only the newest confirmation is worth showing: a second request to
    // Gmail invalidates the first code.
    await db
      .update(emailImports)
      .set({ status: 'confirmation_done', confirmation: null, resolvedAt: now() })
      .where(and(eq(emailImports.userId, userId), eq(emailImports.status, 'confirmation')));
    const recorded = await record({ status: 'confirmation', confirmation });
    return finish(recorded ? 'confirmation' : 'duplicate');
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

  const extractFromEmail = deps.extractFromEmail ?? extractShowFromEmail;
  const pdfDeps = {
    extractFromPdfText: deps.extractFromPdfText ?? extractShowFromPdfText,
    pdfToText: deps.pdfToText ?? defaultPdfToText,
  };

  let ticket: EmailImportTicket | null = null;
  let usedPdf = false;
  try {
    ticket = await chargeToUser(userId, () =>
      withTrace(
        'inbound_email.extract',
        async () => {
          let found: EmailImportTicket | null = bodyLooksLikeTicket
            ? await extractFromEmail(
                email.subject,
                email.body,
                email.from,
                email.date ?? undefined,
              )
            : null;
          if (!usable(found) && parsed.pdfs.length > 0) {
            found = await extractFromPdfs(parsed.pdfs, pdfDeps, userId);
            usedPdf = usable(found);
          }
          return usable(found) ? found : null;
        },
        { userId, tags: ['inbound-email', 'llm'] },
      ),
    );
  } catch (err) {
    if (isDailyLimit(err)) {
      // No row: the message was not looked at, so forwarding it again
      // tomorrow must not be mistaken for a duplicate.
      return {
        ...finish('llm_limit'),
        reject: 'Your Showbook daily limit is used up. Forward it again tomorrow.',
      };
    }
    log.error({ err, event: 'inbound_email.extract_failed', userId }, 'Forwarded mail extraction failed');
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

  const pending = await db
    .select({ id: emailImports.id, ticket: emailImports.ticket })
    .from(emailImports)
    .where(and(eq(emailImports.userId, userId), eq(emailImports.status, 'pending')))
    .orderBy(desc(emailImports.receivedAt));
  const twin = pending.find((row) => row.ticket && isSameShow(row.ticket, ticket));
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
