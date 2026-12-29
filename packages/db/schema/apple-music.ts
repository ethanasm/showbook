import {
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { performers } from './performers';
import { shows } from './shows';
import { users } from './users';

// A user's Apple Music connection, one per user. `user_token_enc` is the
// Music User Token (AES-256-GCM, `packages/api/src/crypto.ts`). Apple gives no
// refresh token: when it stops accepting the token the row is deleted and the
// user connects again. `storefront` is the account's country catalog.
export const userAppleMusicTokens = pgTable('user_apple_music_tokens', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  userTokenEnc: text('user_token_enc').notNull(),
  storefront: text('storefront').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Playlists made in the user's Apple Music library: the Apple counterpart of
// `show_spotify_playlists`, with the same one-per-artist-per-show rule.
export const showAppleMusicPlaylists = pgTable(
  'show_apple_music_playlists',
  {
    showId: uuid('show_id')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    performerId: uuid('performer_id')
      .notNull()
      .references(() => performers.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    playlistId: text('playlist_id').notNull(),
    // The playlist's catalog link, while it is public.
    publicUrl: text('public_url'),
    trackCount: integer('track_count').notNull(),
    durationMs: integer('duration_ms').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('show_apple_music_playlists_show_user_kind_performer_idx').on(
      table.showId,
      table.userId,
      table.kind,
      table.performerId,
    ),
    index('show_apple_music_playlists_performer_idx').on(table.performerId),
    index('show_apple_music_playlists_user_idx').on(table.userId),
  ],
);

// Artists hidden from the Apple Music rail on Discover. Keyed by lower-cased
// name: Apple's library artist ids belong to one library and can change.
export const userAppleMusicSkippedArtists = pgTable(
  'user_apple_music_skipped_artists',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    artistName: text('artist_name').notNull(),
    skippedAt: timestamp('skipped_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: 'user_apple_music_skipped_artists_pkey',
      columns: [table.userId, table.artistName],
    }),
  ],
);
