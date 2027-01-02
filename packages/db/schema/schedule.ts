import { boolean, date, index, integer, pgTable, text, time, timestamp, uuid } from 'drizzle-orm/pg-core';
import { shows } from './shows';
import { users } from './users';

/**
 * What happened to the date, time or place of a saved show, one row per real
 * change. The show itself holds the schedule as it is now. Written only by
 * packages/api/src/schedule/changes.ts, and by nothing while `SCHEDULE_CHANGES`
 * is off.
 */
export const showChanges = pgTable(
  'show_changes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    showId: uuid('show_id')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['moved', 'postponed', 'cancelled', 'venue'] }).notNull(),
    /** The seller's own listing, or an email the person forwarded and confirmed. */
    source: text('source', { enum: ['seller', 'email'] }).notNull(),
    fromStatus: text('from_status', { enum: ['scheduled', 'postponed', 'cancelled'] }).notNull(),
    fromDate: date('from_date'),
    fromTime: time('from_time'),
    /**
     * Venues as they were, without a foreign key: clearing both when the venue
     * goes with its last show made deleting an account fail.
     */
    fromVenueId: uuid('from_venue_id'),
    /** A venue nobody has a show at any more is deleted, and then only this is left. */
    fromVenueName: text('from_venue_name'),
    /** Null while a postponed show has no new date. */
    toDate: date('to_date'),
    toTime: time('to_time'),
    toVenueId: uuid('to_venue_id'),
    /** Where both times are. */
    timeZone: text('time_zone'),
    /** When the source was asked. */
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
    /** It gave the free pass back. */
    passRestored: boolean('pass_restored').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    /** When its owner said "Got it". */
    seenAt: timestamp('seen_at', { withTimezone: true }),
  },
  (table) => [index('show_changes_show_idx').on(table.showId, table.createdAt)],
);

/**
 * What is known about one saved show beyond its date: the start a change gave
 * it, the refund deadline its seller named, what its owner asked to be
 * reminded of, and what its private calendar entry last said.
 */
export const showSchedules = pgTable('show_schedules', {
  showId: uuid('show_id')
    .primaryKey()
    .references(() => shows.id, { onDelete: 'cascade' }),
  /**
   * The date the status and time below are about. Once the show has another
   * one, picked by hand, they no longer count.
   */
  forDate: date('for_date'),
  status: text('status', { enum: ['scheduled', 'postponed', 'cancelled'] })
    .notNull()
    .default('scheduled'),
  startTime: time('start_time'),
  timeZone: text('time_zone'),
  /** As the seller wrote it. The time and zone may be missing. */
  refundDate: date('refund_date'),
  refundTime: time('refund_time'),
  refundZone: text('refund_zone'),
  /** The same as an instant: the end of that day when no time was given. */
  refundAt: timestamp('refund_at', { withTimezone: true }),
  /** It took the place of an earlier one. */
  refundReplaced: boolean('refund_replaced').notNull().default(false),
  refundUrl: text('refund_url'),
  refundReminder: boolean('refund_reminder').notNull().default(false),
  /** The day to check on a ticket that hasn't arrived. */
  deliveryDate: date('delivery_date'),
  /** SEQUENCE of the calendar entry. Null until it was published. */
  calendarSequence: integer('calendar_sequence'),
  /** A hash of what the entry said, to tell when it has to go up. */
  calendarHash: text('calendar_hash'),
  calendarChangedAt: timestamp('calendar_changed_at', { withTimezone: true }),
});

/**
 * The private calendar of an account. The row is the permission: revoking
 * deletes it, and the old address finds nothing. The token is kept readable
 * because its owner can copy the link again.
 */
export const calendarFeeds = pgTable('calendar_feeds', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
