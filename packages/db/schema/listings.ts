import { date, index, pgTable, text, time, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { venues } from './venues';

/**
 * What a venue's own website says is on, as read: one row per production.
 * With `VENUE_SHOWS=on`, `publishListings` (packages/jobs) copies from here
 * into `announcements` and `performances`, which is why what was
 * read points at no venue, artist or person. The `shown_*` columns say what
 * that copy showed.
 */
export const listedProductions = pgTable(
  'listed_productions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** The `id` in packages/scrapers/src/listings/sources.ts. */
    source: text('source').notNull(),
    /** The production's own page. */
    url: text('url').notNull(),
    title: text('title').notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    /** Its first and last day, from a site that doesn't name each performance. */
    runStart: date('run_start'),
    runEnd: date('run_end'),
    /** The stage that site names for the whole run. */
    room: text('room'),
    /** The stage's own street, when it isn't at the company's address. Only then is it somewhere to send people. */
    roomAddress: text('room_address'),
    /** Who else plays. */
    support: text('support').array(),
    /** What the site says about tickets for the whole of it. `moved`: it goes on at another venue. */
    saleState: text('sale_state', { enum: ['on_sale', 'sold_out', 'moved'] }),
    /** The first read that no longer listed it. Null while it is listed. */
    missingSince: timestamp('missing_since', { withTimezone: true }),
    /**
     * What people could see of it in Discover, kept after Ticketmaster's
     * listing takes its place: where, until which day for a run, and the
     * artists it was linked to. That is no news a second time.
     */
    shownVenueId: uuid('shown_venue_id').references(() => venues.id, { onDelete: 'set null' }),
    shownRunEnd: date('shown_run_end'),
    shownPerformerIds: uuid('shown_performer_ids').array(),
  },
  (table) => [uniqueIndex('listed_productions_url_uq').on(table.source, table.url)],
);

/**
 * One start time of a production. Never deleted or marked cancelled because a
 * page stopped listing it: it gets `missing_since`.
 */
export const listedPerformances = pgTable(
  'listed_performances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productionId: uuid('production_id')
      .notNull()
      .references(() => listedProductions.id, { onDelete: 'cascade' }),
    /** The site's own id for it, or `start:` and its local start when it has none. */
    sourceId: text('source_id').notNull(),
    localDate: date('local_date').notNull(),
    /** Null when only the day is published. */
    localTime: time('local_time'),
    timeZone: text('time_zone').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    status: text('status', { enum: ['scheduled', 'postponed', 'cancelled'] }).notNull(),
    /** The room it plays in, which may not be the company's own. */
    room: text('room'),
    ticketUrl: text('ticket_url'),
    /** When tickets go on sale, if the site says. Never worked out. */
    saleStartsAt: timestamp('sale_starts_at', { withTimezone: true }),
    /** The first read that found tickets for sale. */
    ticketsSeenAt: timestamp('tickets_seen_at', { withTimezone: true }),
    /**
     * The last read before that which found them not for sale yet. Tickets
     * opened between the two. Null: no read ever said so, and they may have
     * been on sale all along, so it is not news.
     */
    notOnSaleAt: timestamp('not_on_sale_at', { withTimezone: true }),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    /** The first read that no longer listed it. Null while it is listed. */
    missingSince: timestamp('missing_since', { withTimezone: true }),
    /** When it was first in Discover. */
    shownAt: timestamp('shown_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('listed_performances_source_uq').on(table.productionId, table.sourceId),
    index('listed_performances_starts_idx').on(table.startsAt),
  ],
);

/** When each venue's website was last read with no page failing. */
export const listingReads = pgTable(
  'listing_reads',
  {
    source: text('source').primaryKey(),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull(),
    /** The venue it is, while its shows are in Discover (`VENUE_SHOWS`). */
    venueId: uuid('venue_id').references(() => venues.id, { onDelete: 'set null' }),
    /** The venue's own page with everything that is on. */
    officialUrl: text('official_url'),
    /** Whether the site names each performance or only when a production runs. */
    level: text('level', { enum: ['performances', 'productions'] }).notNull().default('performances'),
  },
  (table) => [index('listing_reads_venue_idx').on(table.venueId)],
);
