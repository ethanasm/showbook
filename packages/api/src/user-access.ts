/**
 * Operator-controlled access per account: the `approved` flag and the two
 * per-user feature switches (Gmail scan, Spotify).
 *
 * The switches exist because the upstream platforms cap how many people may
 * authorize this app, whatever the app itself would allow:
 *
 * - Spotify development mode: 5 users per app.
 * - Google: 100 users of the restricted `gmail.readonly` scope until the app
 *   passes restricted-scope verification and a yearly security assessment.
 *
 * Spotify's limit is far below the number of accounts a deployment admits,
 * so Spotify is off for a new account and the operator turns it on per user
 * from the admin page, which refuses to go past the limit. Gmail's limit is
 * the same as `SHOWBOOK_MAX_USERS` (default 100), so Gmail is on for a new account
 * and the switch is there for the operator to turn it off for one account.
 * The limits are env-tunable for a deployment that has extended access:
 * `SHOWBOOK_SPOTIFY_MAX_USERS` (5), `SHOWBOOK_GMAIL_MAX_USERS` (100).
 *
 * Spotify also has the user's own switch in Preferences (`users.spotify_on`),
 * and so does Apple Music, which has no operator switch.
 *
 * `approved = false` is how the operator takes an account away. Every
 * request path re-reads it (tRPC middleware, the mobile bearer decoder, the
 * cookie session's jwt callback), so a live session stops on its next
 * request, the same way a removal from `AUTH_ALLOWED_EMAILS` does.
 */

import { TRPCError } from '@trpc/server';
import { eq, sql } from 'drizzle-orm';
import { db as defaultDb, users, type Database } from '@showbook/db';
import { isDemoEnabled, isDemoUserId } from '@showbook/shared';
import { isAppleMusicConfigured } from './apple-music';
import { canUseApp } from './subscription';

/** The features an operator switches per account. */
export type AccessFeature = 'gmail' | 'spotify';

export const ACCESS_FEATURES: readonly AccessFeature[] = ['gmail', 'spotify'];

const FEATURE_LIMIT_ENV: Record<AccessFeature, { env: string; fallback: number }> = {
  gmail: { env: 'SHOWBOOK_GMAIL_MAX_USERS', fallback: 100 },
  spotify: { env: 'SHOWBOOK_SPOTIFY_MAX_USERS', fallback: 5 },
};

const FEATURE_LABEL: Record<AccessFeature | 'appleMusic', string> = {
  gmail: 'Gmail import',
  spotify: 'Spotify',
  appleMusic: 'Apple Music',
};

/** How many accounts may have `feature` switched on. */
export function featureUserLimit(feature: AccessFeature): number {
  const { env, fallback } = FEATURE_LIMIT_ENV[feature];
  const parsed = Number.parseInt(process.env[env] ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export interface UserAccess {
  approved: boolean;
  gmail: boolean;
  /** The operator's switch and the user's own, together. */
  spotify: boolean;
  appleMusic: boolean;
}

/** One music service in Preferences: can the account have it, and is it on. */
export interface MusicServiceSwitch {
  available: boolean;
  on: boolean;
}

export interface MusicServices {
  spotify: MusicServiceSwitch;
  appleMusic: MusicServiceSwitch;
}

/**
 * Spotify needs the operator's switch, because of Spotify's user limit.
 * Apple has no such limit, so Apple Music only needs the server to have a
 * key. The user's own switches are on unless they turned one off. The demo
 * account is shared by every visitor, so nobody may connect a service to it.
 */
export function musicServices(user: {
  id: string;
  spotifyEnabled: boolean;
  spotifyOn?: boolean;
  appleMusicOn?: boolean;
}): MusicServices {
  const demo = isDemoUserId(user.id);
  return {
    spotify: {
      available: user.spotifyEnabled === true && !demo,
      on: user.spotifyOn !== false,
    },
    appleMusic: {
      available: isAppleMusicConfigured() && !demo,
      on: user.appleMusicOn !== false,
    },
  };
}

/** The account's access flags, or null when the row is gone. */
export async function getUserAccess(
  userId: string,
  db: Database = defaultDb,
): Promise<UserAccess | null> {
  const [row] = await db
    .select({
      approved: users.approved,
      gmail: users.gmailEnabled,
      spotifyEnabled: users.spotifyEnabled,
      spotifyOn: users.spotifyOn,
      appleMusicOn: users.appleMusicOn,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!row) return null;
  const demo = isDemoUserId(userId);
  const music = musicServices({ ...row, id: userId });
  return {
    // The demo account is gone when the demo is off.
    approved: row.approved && (!demo || isDemoEnabled()),
    gmail: row.gmail && !demo,
    spotify: music.spotify.available && music.spotify.on,
    appleMusic: music.appleMusic.available && music.appleMusic.on,
  };
}

/** True while the account exists and has not been un-approved. */
export async function isUserActive(
  userId: string,
  db: Database = defaultDb,
): Promise<boolean> {
  const access = await getUserAccess(userId, db);
  return access?.approved === true;
}

/**
 * True when the account is approved and has `feature` switched on. A missing
 * row answers false.
 */
export async function userHasFeature(
  userId: string,
  feature: AccessFeature | 'appleMusic',
  db: Database = defaultDb,
): Promise<boolean> {
  const access = await getUserAccess(userId, db);
  return access?.approved === true && access[feature] === true && (await canUseApp(db, userId));
}

/** The refusal a caller without the switch gets from a gated procedure. */
export function featureDisabledError(feature: AccessFeature | 'appleMusic'): TRPCError {
  return new TRPCError({
    code: 'FORBIDDEN',
    message: `${FEATURE_LABEL[feature]} is not enabled for this account.`,
  });
}

export interface FeatureCount {
  enabled: number;
  limit: number;
}

/** Accounts with each switch on, against the platform limit. */
export async function featureCounts(
  db: Database = defaultDb,
): Promise<Record<AccessFeature, FeatureCount>> {
  const [row] = await db
    .select({
      gmail: sql<number>`count(*) filter (where ${users.gmailEnabled})::int`,
      spotify: sql<number>`count(*) filter (where ${users.spotifyEnabled})::int`,
    })
    .from(users);
  return {
    gmail: { enabled: row?.gmail ?? 0, limit: featureUserLimit('gmail') },
    spotify: { enabled: row?.spotify ?? 0, limit: featureUserLimit('spotify') },
  };
}
