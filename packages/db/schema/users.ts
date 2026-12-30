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
  // The user's own switches in Preferences, on by default. Off hides the
  // service everywhere and stops Showbook using it; the connection stays
  // until the user disconnects.
  spotifyOn: boolean('spotify_on').notNull().default(true),
  appleMusicOn: boolean('apple_music_on').notNull().default(true),
  // Unused: new Apple Music playlists are always public. Still here so the
  // release before that one keeps working; drop it in a later migration.
  appleMusicPlaylistsPublic: boolean('apple_music_playlists_public').notNull().default(false),
  // Made by the first checkout on the website.
  stripeCustomerId: text('stripe_customer_id').unique(),
  // The last time the payment page was opened, a claim held while it opens so
  // two tabs can't each get one, and the last time the scheduled check looked at
  // this account (packages/api/src/billing/sync.ts).
  checkoutStartedAt: timestamp('checkout_started_at', { withTimezone: true }),
  checkoutBusyUntil: timestamp('checkout_busy_until', { withTimezone: true }),
  billingCheckedAt: timestamp('billing_checked_at', { withTimezone: true }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
