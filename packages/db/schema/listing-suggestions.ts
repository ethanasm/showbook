import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './users';
import { venues } from './venues';

/**
 * A page somebody says lists a venue's shows, one per person and venue.
 * Private to them, and never fetched: reading a site takes a source we add
 * ourselves (packages/scrapers/src/listings/sources.ts).
 */
export const venueListingSuggestions = pgTable(
  'venue_listing_suggestions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    venueId: uuid('venue_id').references(() => venues.id, { onDelete: 'set null' }),
    venueName: text('venue_name').notNull(),
    url: text('url').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('venue_listing_suggestions_uq').on(table.userId, table.venueId),
    index('venue_listing_suggestions_venue_idx').on(table.venueId),
  ],
);
