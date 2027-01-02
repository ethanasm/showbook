import { boolean, date, pgEnum, pgTable, text, time, timestamp } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users';

export const themeEnum = pgEnum('theme', ['system', 'light', 'dark']);

// Phase 11 (§15o) — user override for the spoiler-curtain default.
// 'style_default' falls back to `prediction.spoilerBlurDefault` from
// the algorithm (true for stable/theatrical, false for rotating/
// improvised); 'always_blur' / 'never_blur' force the behavior.
// Applied across the predicted-setlist tab AND the daily digest's
// PredictedSetlistTile.
export const setlistSpoilersPrefEnum = pgEnum('setlist_spoilers_pref', [
  'always_blur',
  'never_blur',
  'style_default',
]);

export const userPreferences = pgTable('user_preferences', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  theme: themeEnum('theme').default('system'),
  compactMode: boolean('compact_mode').default(false),
  emailNotifications: boolean('email_notifications').default(true),
  pushNotifications: boolean('push_notifications').default(true),
  // No notification makes a sound between these, by the clock in `timeZone`.
  // The same time twice means no quiet hours.
  quietStart: time('quiet_start').notNull().default('22:00'),
  quietEnd: time('quiet_end').notNull().default('08:00'),
  /** Where the person is, as their phone or browser last said. */
  timeZone: text('time_zone'),
  // News about artists and venues they follow, and artists they have seen.
  followAlerts: boolean('follow_alerts').notNull().default(true),
  seenArtistAlerts: boolean('seen_artist_alerts').notNull().default(false),
  // Presale programs they belong to, names only. Nothing here proves it.
  presalePrograms: text('presale_programs').array().notNull().default(sql`'{}'`),
  lastDigestSentAt: timestamp('last_digest_sent_at', { withTimezone: true }),
  /** The day that email was for, where they were. */
  lastDigestDay: date('last_digest_day'),
  // Snapshot idempotency guard for the Discover "New for you" tab, distinct
  // from `lastDigestSentAt` (email only). The digest job advances this for
  // EVERY user (regardless of `emailNotifications`) once it has computed and
  // persisted their `user_digest_entries` snapshot for the day, so a pg-boss
  // retry mid-run won't re-delete/re-clear a snapshot that was already built.
  // It also drives the per-user cutoff (coalesce computed -> sent -> 7d back).
  lastDigestComputedAt: timestamp('last_digest_computed_at', {
    withTimezone: true,
  }),
  setlistSpoilers: setlistSpoilersPrefEnum('setlist_spoilers').default(
    'style_default',
  ),
  // GDPR Art. 6 / Art. 28 consent record for the Gmail-import flow,
  // which ships the matched email subject + body (first 8 KB) to Groq
  // (third-party AI processor) to extract ticket details. Null = the
  // user hasn't been shown the disclosure yet; a timestamp = they
  // accepted at that wall-clock moment. The Gmail scan UI gates on
  // this column being non-null. Operator-triggered re-scans from
  // `/admin` are intentionally ungated.
  acceptedGmailScanAt: timestamp('accepted_gmail_scan_at', {
    withTimezone: true,
  }),
  // When the user said yes to sending what they type, upload and save to
  // the AI service (Groq). Null = not asked yet, said no, or turned it off,
  // and nothing is sent. Gmail import and email forwarding ask separately.
  acceptedAiAt: timestamp('accepted_ai_at', { withTimezone: true }),
  // When the user finished the mobile first-run wizard. The app's local
  // SecureStore flag is wiped on every sign-out, so this is the durable
  // record: the app checks it before showing the wizard again.
  completedOnboardingAt: timestamp('completed_onboarding_at', {
    withTimezone: true,
  }),
});
