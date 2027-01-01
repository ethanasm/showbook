import { sql } from 'drizzle-orm';
import {
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users';
import { shows } from './shows';

/**
 * Ticket import by email forwarding.
 *
 * - `email_forwarding_addresses`: one row per user who turned forwarding on.
 *   The row IS the opt-in: no row, no address, and mail to a stale token is
 *   dropped. `token` is the unguessable part of the address; rotating
 *   replaces it in place, so the old address stops working at once. Deleting
 *   the account cascades the row away, which disables the address.
 *
 * - `email_imports`: one row per message the inbound endpoint processed.
 *   It never holds the email: no subject, no sender, no body. What it keeps:
 *   - `message_key`, a SHA-256 of the Message-ID header (or of the raw bytes
 *     when there is none), so a message delivered twice is not sent to the
 *     LLM twice;
 *   - `status`, what happened to it;
 *   - `ticket`, the structured extraction result, only while the row is
 *     `pending` (cleared on import or dismiss);
 *   - `confirmation`, the code and link from Gmail's "confirm forwarding
 *     address" mail, only while the row is `confirmation`.
 *   Rows also count toward the per-user daily cap on processed messages.
 */

export const emailForwardingAddresses = pgTable('email_forwarding_addresses', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  rotatedAt: timestamp('rotated_at', { withTimezone: true }),
});

/**
 * What happened to a forwarded message.
 * - `pending`: a ticket was extracted and waits for the user's review.
 * - `imported`: the user added it as a show (`show_id`).
 * - `dismissed`: the user discarded it.
 * - `merged`: a second email about a show that is already pending; its
 *   details were folded into that row.
 * - `not_ticket`: the pre-filter or the model found no ticket in it.
 * - `confirmation`: Gmail's forwarding-confirmation mail, waiting for the
 *   user to act on the code.
 * - `confirmation_done`: a confirmation the user dismissed.
 * - `failed`: the message could not be parsed or the model call failed.
 */
export type EmailImportStatus =
  | 'pending'
  | 'imported'
  | 'dismissed'
  | 'merged'
  | 'not_ticket'
  | 'confirmation'
  | 'confirmation_done'
  | 'failed';

/** Mirrors `ExtractedTicketInfo` in `packages/api/src/groq.ts`. */
export interface EmailImportTicket {
  headliner: string;
  production_name: string | null;
  venue_name: string | null;
  venue_city: string | null;
  venue_state: string | null;
  date: string | null;
  /** The start on the venue's clock (HH:MM). Absent on rows from before 2027. */
  time?: string | null;
  seat: string | null;
  price: string | null;
  ticket_count: number | null;
  kind_hint: 'concert' | 'theatre' | 'comedy' | 'festival' | null;
  confidence: 'high' | 'medium' | 'low';
}

export interface EmailImportConfirmation {
  /** The numeric confirmation code Gmail asks the user to type. */
  code: string | null;
  /** The confirmation link, kept only when it points at a Google mail host. */
  url: string | null;
  /** The Gmail account that asked to forward, so the user can check it is theirs. */
  requester: string | null;
}

export const emailImports = pgTable(
  'email_imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    messageKey: text('message_key').notNull(),
    status: text('status').$type<EmailImportStatus>().notNull(),
    ticket: jsonb('ticket').$type<EmailImportTicket>(),
    confirmation: jsonb('confirmation').$type<EmailImportConfirmation>(),
    showId: uuid('show_id').references(() => shows.id, { onDelete: 'set null' }),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('email_imports_user_message_key_idx').on(table.userId, table.messageKey),
    index('email_imports_show_idx')
      .on(table.showId)
      .where(sql`${table.showId} IS NOT NULL`),
    index('email_imports_user_status_idx').on(table.userId, table.status),
    index('email_imports_user_received_idx').on(table.userId, table.receivedAt),
  ],
);
