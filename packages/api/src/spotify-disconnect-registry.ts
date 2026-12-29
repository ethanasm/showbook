/**
 * Registry of Spotify-shaped data on the schema, categorized by what
 * `disconnectSpotify` should do with it on user disconnect. See SI-09
 * in the setlist-intelligence plan review (knowledge vault).
 *
 * Why this exists: Spotify-derived columns + tables land across
 * multiple phases of the setlist-intelligence rollout (Phase 0 token
 * storage, Phase 3 playlist URLs + track-resolution catalog, Phase 7
 * priming counts + year-end playlist IDs, Phase 9 skipped-artists
 * list, etc.). Without a single place to enumerate them, the next
 * column-adder writes ad-hoc cleanup into `disconnectSpotify` (or
 * forgets), and we ship a privacy bug: user disconnects → personal
 * stats stick around forever.
 *
 * The companion test (`spotify-disconnect-registry.test.ts`) walks
 * every pgTable exported from `@showbook/db`, finds anything
 * Spotify-shaped (table name starting `user_spotify_`, or any column
 * whose name contains `spotify`), and asserts each appears in
 * EXACTLY ONE of the four lists below. Anything missing fails the
 * build, forcing an explicit categorization decision in the PR that
 * adds the column.
 *
 * V1 (Phase 0) ships the arrays empty. Phases 3, 7, 8, 9, 11 add
 * entries as they land columns. The scan test runs on every CI
 * build, so the contract enforces itself.
 */

/** A user-personal column that's cleared (set to NULL) on disconnect. */
export interface UserScopedPurgeColumn {
  /** Drizzle table name in the DB (e.g. 'shows', 'users'). */
  table: string;
  /** Column to clear. */
  column: string;
  /** Column on `table` that holds the disconnecting user's id. */
  filter: string;
}

/** A user-scoped table whose rows are DELETEd for the disconnecting user. */
export interface UserScopedPurgeTable {
  /** Drizzle table name (e.g. 'user_spotify_skipped_artists'). */
  table: string;
  /** Column on `table` that holds the disconnecting user's id. */
  filter: string;
}

/**
 * User-personal Spotify-derived columns to clear on disconnect.
 * Grows as Phases 3, 7+ ship columns. Phase 0 is empty.
 */
export const USER_SCOPED_PURGE_COLUMNS: readonly UserScopedPurgeColumn[] = [
  // Phase 3: the playlist-url columns originally proposed in the spec
  // were replaced by a dedicated `show_spotify_playlists` table (see
  // USER_SCOPED_PURGE_TABLES below), which lets a single show carry
  // multiple kinds (hype + heard) without proliferating columns. The
  // legacy stubs are kept here for plan-fidelity:
  //   { table: 'shows', column: 'spotify_playlist_url', filter: 'user_id' },
  //   { table: 'shows', column: 'spotify_attended_playlist_url', filter: 'user_id' },
  // Phase 7 — per-show priming counts derived from the user's
  // /me/player/recently-played history, plus the year-end-soundtrack
  // playlist-id map on users. All three wipe on disconnect.
  { table: 'shows', column: 'spotify_prep_track_count', filter: 'user_id' },
  { table: 'shows', column: 'spotify_post_track_count', filter: 'user_id' },
  { table: 'users', column: 'spotify_year_playlists', filter: 'id' },
];

/**
 * Whole user-scoped Spotify tables to DELETE on disconnect.
 * Grows in Phase 9. Phase 0 is empty.
 */
export const USER_SCOPED_PURGE_TABLES: readonly UserScopedPurgeTable[] = [
  // Phase 3 — the (showId, userId, kind) row referencing a Showbook-
  // created Spotify playlist. Wiping these on disconnect means
  // re-connecting and re-creating the playlist starts a clean
  // idempotency record; the playlists themselves stay on Spotify
  // (we never delete from Spotify on disconnect).
  { table: 'show_spotify_playlists', filter: 'user_id' },
  // Phase 9 — per-user dismiss list for the Spotify-follow rail.
  // A re-connect after disconnect should start with a clean slate
  // so freshly-followed artists from the previous Spotify account
  // don't stay hidden under a new one.
  { table: 'user_spotify_skipped_artists', filter: 'user_id' },
];

/**
 * Spotify-shaped data that is CATALOG-shared across all users.
 * Disconnect leaves these untouched — wiping them would break the
 * feature for every other user who has the same song in their
 * setlists. Listed here so the schema-scan test treats them as
 * intentionally kept, not "you forgot to handle this."
 *
 * Format: 'tableName.columnName' (db column name, snake_case).
 */
export const CATALOG_KEEP_COLUMNS: readonly string[] = [
  // No longer written: track lookups live in memory only
  // (`spotify-track-resolver.ts`). Still read by the album-drop boost.
  'songs.spotify_track_id',
  // Phase 11 §15m — Spotify artist id on `performers` is shared
  // catalog data (looked up once per artist, reused for everyone) so
  // disconnect leaves it intact.
  'performers.spotify_artist_id',
  // Phase 11 §15m — `albums` is a per-performer catalog (release
  // dates / track lists) populated by the album-metadata-fill cron
  // from public Spotify endpoints. Catalog-shared, no user
  // attribution; disconnect leaves it alone.
  'albums.spotify_album_id',
];

/**
 * User-scoped Spotify tables/columns with their own handling, outside the
 * two purge lists.
 *
 * Format: 'tableName' for whole-table,
 * 'tableName.columnName' for column-level.
 */
export const USER_SCOPED_AUDIT: readonly string[] = [
  // The token row itself: `spotify-tokens.ts` deletes it directly, at once
  // on disconnect and within days when the user revoked on Spotify's side.
  'user_spotify_tokens',
  // The operator's per-user Spotify switch (user-access.ts). It says
  // whether the account may connect at all, so a disconnect leaves it: the
  // user reconnecting later should not need the operator again.
  'users.spotify_enabled',
  // The user's own switch in Preferences. It outlives the connection too.
  'users.spotify_on',
];
