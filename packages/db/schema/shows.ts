import {
  boolean,
  date,
  decimal,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { PerformerSetlistsMap } from '@showbook/shared';
import { users } from './users';
import { venues } from './venues';
import { performers } from './performers';

export const kindEnum = pgEnum('kind', [
  'concert',
  'theatre',
  'comedy',
  'festival',
  'film',
  'unknown',
]);

export const stateEnum = pgEnum('state', ['past', 'ticketed', 'watching']);

// Per-user manual override for a show's ticket availability. Nullable means
// "no override" (the normal case). `sold_out` and `cancelled` are mutually
// exclusive and orthogonal to `state` — a past show can have been cancelled,
// a watching show can be sold out. Distinct from the announcements-side
// `on_sale_status` enum, which is TM-derived for the public discovery feed.
export const ticketStatusEnum = pgEnum('ticket_status', [
  'sold_out',
  'cancelled',
]);

// What became of a past show its owner didn't see. Null: they were there.
export const attendanceEnum = pgEnum('attendance', ['missed', 'sold']);

export const performerRoleEnum = pgEnum('performer_role', [
  'headliner',
  'support',
  'cast',
]);

export const shows = pgTable(
  'shows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: kindEnum('kind').notNull(),
    state: stateEnum('state').notNull(),
    // Manual per-user override; null = no override. See ticketStatusEnum.
    ticketStatus: ticketStatusEnum('ticket_status'),
    // Only on a past show. It stays in the list and out of every count.
    attendance: attendanceEnum('attendance'),
    // Every memory added to `notes`, so one sent again isn't added twice.
    memoryIds: uuid('memory_ids').array().notNull().default(sql`'{}'::uuid[]`),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id),
    // Nullable: state='watching' AND date IS NULL means "intent without a
    // committed performance date" — typically a multi-night theatre run the
    // user wants to see but hasn't picked a night for yet. Once the user
    // picks a date or buys tickets, this is set. Not "missing data."
    date: date('date'),
    endDate: date('end_date'),
    // The performance this is a ticket to or a watch on, when it is known.
    // The show keeps its own id whatever happens to the performance. The
    // foreign key (ON DELETE SET NULL) is in migration 0085 only: importing
    // `performances` here would be a cycle.
    performanceId: uuid('performance_id'),
    // What it was saved from on a venue's own website, which outlives the
    // listing in Discover. Foreign key (ON DELETE SET NULL) in migration 0099.
    listedProductionId: uuid('listed_production_id'),
    seat: text('seat'),
    pricePaid: decimal('price_paid', { precision: 10, scale: 2 }),
    ticketCount: integer('ticket_count').notNull().default(1),
    tourName: text('tour_name'),
    productionName: text('production_name'),
    // Legacy column — kept for historical rows. New writes go to `setlists`.
    setlist: text('setlist').array(),
    setlists: jsonb('setlists').$type<PerformerSetlistsMap>(),
    photos: text('photos').array(),
    coverImageUrl: text('cover_image_url'),
    sourceRefs: jsonb('source_refs'),
    ticketUrl: text('ticket_url'),
    notes: text('notes'),
    /** Nothing is sent to a phone about this show. */
    alertsMuted: boolean('alerts_muted').notNull().default(false),
    // Phase 7 of setlist-intelligence — per-show pre/post Spotify
    // "priming" track counts derived from /me/player/recently-played.
    // Set once the show flips past + 6h; frozen thereafter.
    spotifyPrepTrackCount: smallint('spotify_prep_track_count'),
    spotifyPostTrackCount: smallint('spotify_post_track_count'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('shows_user_state_idx').on(table.userId, table.state),
    index('shows_user_date_idx').on(table.userId, table.date),
    index('shows_user_kind_idx').on(table.userId, table.kind),
    index('shows_venue_idx').on(table.venueId),
    index('shows_performance_idx').on(table.performanceId).where(sql`${table.performanceId} IS NOT NULL`),
  ]
);

export const showPerformers = pgTable(
  'show_performers',
  {
    showId: uuid('show_id')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    performerId: uuid('performer_id')
      .notNull()
      .references(() => performers.id),
    role: performerRoleEnum('role').notNull(),
    characterName: text('character_name'),
    sortOrder: integer('sort_order').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.showId, table.performerId, table.role] }),
    index('show_performers_performer_idx').on(table.performerId),
  ]
);
