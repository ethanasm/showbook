import { date, index, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { announcements } from './announcements';
import { performances } from './performances';
import { performers } from './performers';
import { users } from './users';
import { venues } from './venues';

/**
 * News for one person about an artist or a venue: a night that was added, a
 * run that goes on longer, a new show. One row per piece of news, whatever
 * number of follows it matches. Found by packages/jobs/src/find-notices.ts;
 * the words are made from it when it is read.
 */
export const showNotices = pgTable(
  'show_notices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['added_night', 'extension', 'support', 'festival', 'new_show'] }).notNull(),
    /** What they follow that it is about. */
    reasons: text('reasons', { enum: ['artist', 'venue', 'seen'] }).array().notNull(),
    /** The act at the venue, so the same news has one row. */
    subject: text('subject').notNull(),
    /** As it was called then, in case the listing goes away. */
    title: text('title').notNull(),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    announcementId: uuid('announcement_id').references(() => announcements.id, { onDelete: 'set null' }),
    /** The first of the new nights. It outlives its announcement when nights are joined into a run. */
    performanceId: uuid('performance_id').references(() => performances.id, { onDelete: 'set null' }),
    /** The followed artists on the bill, for support acts and festivals. */
    performerIds: uuid('performer_ids').array().notNull(),
    /** The new nights, the first one first. */
    dates: date('dates').array().notNull(),
    firstDate: date('first_date').notNull(),
    lastDate: date('last_date').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('show_notices_once_uq').on(table.userId, table.subject, table.firstDate, table.performerIds),
    index('show_notices_user_idx').on(table.userId, table.createdAt),
    index('show_notices_venue_idx').on(table.venueId),
    index('show_notices_announcement_idx').on(table.announcementId),
    index('show_notices_performance_idx').on(table.performanceId),
  ],
);

/** When each support act was first on a bill, because the listing itself doesn't say. */
export const announcementSupports = pgTable(
  'announcement_supports',
  {
    announcementId: uuid('announcement_id')
      .notNull()
      .references(() => announcements.id, { onDelete: 'cascade' }),
    performerId: uuid('performer_id')
      .notNull()
      .references(() => performers.id, { onDelete: 'cascade' }),
    /** Null for those that were there when we started to look. */
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.announcementId, table.performerId] }),
    index('announcement_supports_performer_idx').on(table.performerId),
  ],
);
