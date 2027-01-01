import { date, index, integer, pgTable, text, time, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { announcements } from './announcements';
import { venues } from './venues';

/**
 * One performance on one night: the 2 PM and the 8 PM of the same play are two
 * rows. An announcement is the run they belong to, and a show is one person's
 * ticket to or watch on one of them. Shared by everyone, so nothing personal
 * goes here. Written by `recordPerformance`.
 */
export const performances = pgTable(
  'performances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    announcementId: uuid('announcement_id').references(() => announcements.id, { onDelete: 'set null' }),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    /** The day at the venue. For a postponed one, the day it was last set for. */
    localDate: date('local_date').notNull(),
    /** Null when only the date is known. Never filled in with midnight. */
    localTime: time('local_time'),
    timeZone: text('time_zone'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    status: text('status', { enum: ['scheduled', 'postponed', 'cancelled'] })
      .notNull()
      .default('scheduled'),
    source: text('source').notNull(),
    /** The source's own id for it. */
    sourceId: text('source_id').notNull(),
    /** Goes up by one when the date, time, end or status changes. */
    revision: integer('revision').notNull().default(1),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('performances_source_uq').on(table.source, table.sourceId),
    index('performances_announcement_idx').on(table.announcementId),
    index('performances_venue_date_idx').on(table.venueId, table.localDate),
  ],
);
