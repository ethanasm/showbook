import { date, index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { shows } from './shows';
import { users } from './users';

/**
 * The one free Pro pass an account gets, for one show. The primary key is what
 * makes it one: two phones claiming at the same moment write the same row.
 * Written only by packages/api/src/show-pass.ts.
 */
export const showPasses = pgTable(
  'show_passes',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Null once the show is deleted. The pass stays used. */
    showId: uuid('show_id').references(() => shows.id, { onDelete: 'set null' }),
    /** Null while it can be claimed: after a cancelled show gave it back. */
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    /**
     * The show's last day when it was claimed. Editing the show's date doesn't
     * move the pass; a performance its source moved does.
     */
    lastDay: date('last_day'),
    /** When the show was known to have a ticket, in time to extend the pass. */
    ticketedAt: timestamp('ticketed_at', { withTimezone: true }),
    /** The cancellation that last gave it back, so its repeats don't. */
    restoredFor: text('restored_for'),
  },
  (table) => [index('show_passes_show_idx').on(table.showId).where(sql`${table.showId} IS NOT NULL`)],
);

/**
 * What a pass has had read by AI, one row per distinct email or flyer. The key
 * is a hash: nothing of the message is kept.
 */
export const showPassUses = pgTable(
  'show_pass_uses',
  {
    userId: text('user_id')
      .notNull()
      .references(() => showPasses.userId, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['email', 'flyer'] }).notNull(),
    submissionKey: text('submission_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ name: 'show_pass_uses_pkey', columns: [table.userId, table.kind, table.submissionKey] })],
);
