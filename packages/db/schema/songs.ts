import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { performers } from './performers';

// First-class song entity, scoped per-performer. Keyed display by `(performer,
// LOWER(title))` — case-folded so "Heroes" and "heroes" collapse.
// `spotify_track_id` is no longer written (lookups are in memory only, see
// packages/api/src/spotify-track-resolver.ts); '__none__' marks an old miss.
//
// The four `historical_*` / `current_gap_*` columns power the §15c gap-based
// rotating-style prediction added in Phase 5; declared here so the schema
// migration that creates `songs` doesn't have to be amended later.
export const songs = pgTable(
  'songs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    performerId: uuid('performer_id')
      .notNull()
      .references(() => performers.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    isCover: boolean('is_cover').notNull().default(false),
    coverOf: text('cover_of'),
    spotifyTrackId: text('spotify_track_id'),
    // 30-second preview clip from Apple's iTunes Search API. Never a
    // Spotify URL: Spotify's terms bar storing its content.
    previewUrl: text('preview_url'),
    // The song's page in the iTunes Store, from the same lookup. Apple only
    // allows a clip next to a store badge that links there, so a clip without
    // this is not played; the next tap looks the song up again.
    previewStoreUrl: text('preview_store_url'),
    // When the iTunes lookup last finished for this row. Lets the cache
    // check tell "iTunes has no clip" from "we never asked".
    previewCheckedAt: timestamp('preview_checked_at'),
    durationMs: integer('duration_ms'),
    firstKnownPerformance: date('first_known_performance'),
    historicalPlayCount: integer('historical_play_count').notNull().default(0),
    historicalMeanGap: real('historical_mean_gap'),
    lastPlayedDate: date('last_played_date'),
    currentGapShows: integer('current_gap_shows'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('songs_performer_title_idx').on(
      table.performerId,
      sql`LOWER(${table.title})`,
    ),
    index('songs_spotify_idx')
      .on(table.spotifyTrackId)
      .where(sql`${table.spotifyTrackId} IS NOT NULL`),
    // Hot path for the gap-based rotating prediction: rank a performer's
    // catalogue by current overdue-ness once the song has enough history to
    // mean something (≥3 plays).
    index('songs_overdue_idx')
      .on(table.performerId, table.currentGapShows.desc())
      .where(sql`${table.historicalPlayCount} >= 3`),
  ],
);
