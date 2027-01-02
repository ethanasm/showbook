import { date, index, integer, pgTable, text, time, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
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
    /** Its status in the source's own word. Ticketmaster's `offsale` doesn't mean sold out. */
    sourceStatus: text('source_status'),
    /** The source's id for where it is played, which says whether that changed. */
    sourceVenueId: text('source_venue_id'),
    /** Where this one performance is sold, on the official site. */
    ticketUrl: text('ticket_url'),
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

/**
 * When tickets to a performance are sold, as its source announced it: the
 * public sale and each presale are a row each. Written by `recordSales`.
 */
export const performanceSales = pgTable(
  'performance_sales',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    performanceId: uuid('performance_id')
      .notNull()
      .references(() => performances.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['public', 'presale'] }).notNull(),
    /** What the source calls a presale. Null for the public sale. */
    name: text('name'),
    /** Null while the source lists the sale without a usable time. */
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    url: text('url'),
    /** Goes up by one when the start changes, so a reminder can tell that it moved. */
    revision: integer('revision').notNull().default(1),
    /** The time it was set for before, and when we saw it change. */
    movedFrom: timestamp('moved_from', { withTimezone: true }),
    movedAt: timestamp('moved_at', { withTimezone: true }),
    /** The same as the performance's own for a sale that was known from the start. */
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    /** The first look that no longer listed it. Null while it is listed. */
    missingSince: timestamp('missing_since', { withTimezone: true }),
  },
  (table) => [
    index('performance_sales_performance_idx').on(table.performanceId),
    uniqueIndex('performance_sales_public_uq').on(table.performanceId).where(sql`${table.kind} = 'public'`),
    index('performance_sales_starts_idx').on(table.startsAt),
  ],
);
