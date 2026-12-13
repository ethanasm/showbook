import { boolean, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text('name'),
  email: text('email'),
  emailVerified: timestamp('email_verified', { mode: 'date' }),
  image: text('image'),
  // Phase 7 of setlist-intelligence — { [year]: spotifyPlaylistId }. The
  // Dec-31 year-end-soundtrack cron writes here; on re-run for the same
  // year it overwrites the existing Spotify playlist rather than creating
  // a duplicate.
  spotifyYearPlaylists: jsonb('spotify_year_playlists').$type<Record<string, string>>(),
  // Operator-controlled access (admin page). `approved = false` cuts the
  // account off on its next request, cookie or bearer. The two feature
  // switches exist because the upstream platforms cap how many people may
  // authorize the app: Spotify development mode allows 5 users, and Google
  // allows 100 users of the restricted gmail.readonly scope until the app
  // passes restricted-scope verification. Spotify is off for a new account
  // (migration 0069 turned it on for accounts that had connected it). Gmail is
  // on for a new account: the account limit is well under Google's 100.
  approved: boolean('approved').notNull().default(true),
  gmailEnabled: boolean('gmail_enabled').notNull().default(true),
  spotifyEnabled: boolean('spotify_enabled').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
