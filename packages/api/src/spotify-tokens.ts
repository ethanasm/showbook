/**
 * Persistent server-side store + refresh wrapper for a user's Spotify
 * OAuth tokens. The single source of truth for any backend code that
 * needs a user-scoped Spotify token: `ensureFreshUserToken(userId)`.
 *
 * Other modules MUST NOT query `user_spotify_tokens` directly — the
 * refresh + revoked-handling logic lives here, and bypassing it leaks
 * stale tokens. The token text columns are AES-256-GCM ciphertext;
 * `decrypt` lives in `crypto.ts`.
 *
 * These exports cover every legitimate touchpoint:
 *   - `persistInitialToken` — called once by the OAuth callback after
 *     `exchangeAuthorizationCode` (Phase 0).
 *   - `ensureFreshUserToken` — read path; auto-refreshes within 60s of
 *     expiry; sets `revoked_at` on Spotify 401 or `invalid_grant`.
 *   - `isSpotifyConnected` — cheap "is there a non-revoked row?" check
 *     for UI gating.
 *   - `disconnectSpotify` — operator/user-initiated disconnect; deletes
 *     the row and the user's other Spotify data at once.
 *   - `purgeRevokedSpotifyUsers` — the same for connections removed on
 *     Spotify's side, run nightly.
 */

import { and, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { child } from '@showbook/observability';
import { db, userSpotifyTokens } from '@showbook/db';
import { decrypt, encrypt } from './crypto';
import { userHasFeature } from './user-access';
import {
  refreshSpotifyToken,
  SpotifyError,
  type SpotifyMe,
  type SpotifyTokenSet,
} from './spotify';
import {
  USER_SCOPED_PURGE_COLUMNS,
  USER_SCOPED_PURGE_TABLES,
} from './spotify-disconnect-registry';

const log = child({ component: 'api.spotify-tokens', provider: 'spotify' });

// Refresh window: when the persisted access token has fewer than this
// many milliseconds of validity left, transparently refresh on the next
// `ensureFreshUserToken` call. 60s buys enough cushion for the worst
// case of a token used right at the boundary of a long-running request.
const REFRESH_WINDOW_MS = 60_000;

interface PersistInitialTokenInput {
  userId: string;
  tokens: SpotifyTokenSet;
  profile: SpotifyMe;
}

/**
 * Whether a failed refresh means the connection is gone for good. Spotify
 * answers a revoked refresh token with 400 `invalid_grant`, not 401. Other
 * 400s (`invalid_client`, `invalid_request`) are our fault, not a revocation.
 */
function isRevokedRefresh(err: unknown): err is SpotifyError {
  if (!(err instanceof SpotifyError)) return false;
  if (err.status === 401) return true;
  return err.status === 400 && /"error"\s*:\s*"invalid_grant"/.test(err.detail ?? '');
}

/** The stored access token if it is live and unexpired. Never refreshes. */
async function currentAccessToken(userId: string): Promise<string | null> {
  const [row] = await db
    .select({
      accessTokenEnc: userSpotifyTokens.accessTokenEnc,
      expiresAt: userSpotifyTokens.expiresAt,
    })
    .from(userSpotifyTokens)
    .where(and(eq(userSpotifyTokens.userId, userId), isNull(userSpotifyTokens.revokedAt)))
    .limit(1);
  if (!row || row.expiresAt.getTime() <= Date.now()) return null;
  return decrypt(row.accessTokenEnc);
}

/**
 * Called by the OAuth callback after `exchangeAuthorizationCode`. Replaces
 * any existing row for the user (re-connect after disconnect creates a
 * new connection, not a stale half-state).
 */
export async function persistInitialToken(
  input: PersistInitialTokenInput,
): Promise<void> {
  const expiresAt = new Date(Date.now() + input.tokens.expiresIn * 1000);
  const now = new Date();
  await db
    .insert(userSpotifyTokens)
    .values({
      userId: input.userId,
      accessTokenEnc: encrypt(input.tokens.accessToken),
      refreshTokenEnc: encrypt(input.tokens.refreshToken),
      scope: input.tokens.scope,
      expiresAt,
      spotifyUserId: input.profile.id,
      displayName: input.profile.displayName,
      product: input.profile.product,
      lastRefreshedAt: now,
      createdAt: now,
      updatedAt: now,
      // Reset audit columns so a re-connect after a previous disconnect
      // looks like a fresh row rather than a "revoked but somehow
      // working" hybrid.
      revokedAt: null,
      revokedReason: null,
    })
    .onConflictDoUpdate({
      target: userSpotifyTokens.userId,
      set: {
        accessTokenEnc: encrypt(input.tokens.accessToken),
        refreshTokenEnc: encrypt(input.tokens.refreshToken),
        scope: input.tokens.scope,
        expiresAt,
        spotifyUserId: input.profile.id,
        displayName: input.profile.displayName,
        product: input.profile.product,
        lastRefreshedAt: now,
        updatedAt: now,
        revokedAt: null,
        revokedReason: null,
      },
    });
  log.info(
    {
      event: 'spotify.connect.success',
      userId: input.userId,
      spotifyUserId: input.profile.id,
      scopes: input.tokens.scope.split(' ').length,
    },
    'Spotify connection persisted',
  );
}

/**
 * Returns a usable access token for the given user, or `null` when the
 * user isn't connected (or has been revoked). Auto-refreshes when within
 * REFRESH_WINDOW_MS of expiry. On a Spotify 401 or `invalid_grant` during refresh, marks
 * the row revoked and returns null — caller should surface the connect
 * modal.
 */
export async function ensureFreshUserToken(
  userId: string,
): Promise<string | null> {
  // The per-user Spotify switch (user-access.ts). With it off the account
  // reads as not connected everywhere a user token would be used: tRPC
  // procedures, the nightly Spotify crons, the mobile playback token.
  if (!(await userHasFeature(userId, 'spotify'))) return null;
  const [row] = await db
    .select()
    .from(userSpotifyTokens)
    .where(
      and(
        eq(userSpotifyTokens.userId, userId),
        isNull(userSpotifyTokens.revokedAt),
      ),
    )
    .limit(1);
  if (!row) return null;

  const now = Date.now();
  if (row.expiresAt.getTime() > now + REFRESH_WINDOW_MS) {
    // Fast path: still fresh.
    await db
      .update(userSpotifyTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(userSpotifyTokens.userId, userId));
    return decrypt(row.accessTokenEnc);
  }

  // Refresh.
  let refreshed: SpotifyTokenSet;
  try {
    refreshed = await refreshSpotifyToken(decrypt(row.refreshTokenEnc));
  } catch (err) {
    if (isRevokedRefresh(err)) {
      const reason = err.status === 401 ? '401_from_spotify' : 'invalid_grant';
      // Spotify revoked us (user disconnected on their end, or scope
      // changed). Mark the row revoked and bail; UI surfaces re-connect.
      // Only the token that was refused: a concurrent refresh or reconnect
      // may have stored a new one while this request was in flight.
      const revoked = await db
        .update(userSpotifyTokens)
        .set({
          revokedAt: new Date(),
          revokedReason: reason,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(userSpotifyTokens.userId, userId),
            eq(userSpotifyTokens.refreshTokenEnc, row.refreshTokenEnc),
            isNull(userSpotifyTokens.revokedAt),
          ),
        )
        .returning({ userId: userSpotifyTokens.userId });
      if (revoked.length === 0) return currentAccessToken(userId);
      log.warn(
        { event: 'spotify.connect.revoked', userId, reason },
        'Spotify token revoked by provider',
      );
      return null;
    }
    log.error(
      { err, event: 'spotify.token.refresh_failed', userId },
      'Spotify token refresh failed',
    );
    throw err;
  }

  const expiresAt = new Date(Date.now() + refreshed.expiresIn * 1000);
  const updateNow = new Date();
  await db
    .update(userSpotifyTokens)
    .set({
      accessTokenEnc: encrypt(refreshed.accessToken),
      refreshTokenEnc: encrypt(refreshed.refreshToken),
      scope: refreshed.scope,
      expiresAt,
      lastRefreshedAt: updateNow,
      lastUsedAt: updateNow,
      updatedAt: updateNow,
    })
    .where(eq(userSpotifyTokens.userId, userId));

  log.info(
    { event: 'spotify.token.refreshed', userId },
    'Spotify access token refreshed',
  );

  return refreshed.accessToken;
}

/**
 * Lightweight "is the user connected?" check for connection-status UI.
 * Doesn't decrypt or refresh — useful in render paths where any extra
 * work would be wasted if the answer is "no."
 */
export async function isSpotifyConnected(userId: string): Promise<boolean> {
  if (!(await userHasFeature(userId, 'spotify'))) return false;
  const [row] = await db
    .select({ userId: userSpotifyTokens.userId })
    .from(userSpotifyTokens)
    .where(
      and(
        eq(userSpotifyTokens.userId, userId),
        isNull(userSpotifyTokens.revokedAt),
      ),
    )
    .limit(1);
  return !!row;
}

export interface SpotifyConnectionStatus {
  connected: boolean;
  displayName?: string | null;
  product?: string | null;
  spotifyUserId?: string | null;
  scope?: string | null;
}

/**
 * Read the connection's display metadata for the connection-status tRPC
 * procedure. Doesn't return the token. Returns `connected: false` when
 * the user has no row or the row is revoked.
 */
export async function getConnectionStatus(
  userId: string,
): Promise<SpotifyConnectionStatus> {
  if (!(await userHasFeature(userId, 'spotify'))) return { connected: false };
  const [row] = await db
    .select({
      displayName: userSpotifyTokens.displayName,
      product: userSpotifyTokens.product,
      spotifyUserId: userSpotifyTokens.spotifyUserId,
      scope: userSpotifyTokens.scope,
      revokedAt: userSpotifyTokens.revokedAt,
    })
    .from(userSpotifyTokens)
    .where(eq(userSpotifyTokens.userId, userId))
    .limit(1);
  if (!row || row.revokedAt) return { connected: false };
  return {
    connected: true,
    displayName: row.displayName,
    product: row.product,
    spotifyUserId: row.spotifyUserId,
    scope: row.scope,
  };
}

/**
 * Delete everything Showbook holds about a user's Spotify account: the
 * token row, and the Spotify-derived columns and tables listed in
 * `spotify-disconnect-registry.ts`. The companion schema-scan test fails
 * the build if a new Spotify-shaped column isn't categorized there.
 */
async function deleteUserSpotifyData(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: string,
): Promise<void> {
  await tx.delete(userSpotifyTokens).where(eq(userSpotifyTokens.userId, userId));

  // Table, column and filter names come from the hardcoded registry, never
  // from user input, so `sql.raw` is safe. The user id is parameterized.
  for (const entry of USER_SCOPED_PURGE_COLUMNS) {
    await tx.execute(sql`
      UPDATE ${sql.raw(`"${entry.table}"`)}
      SET ${sql.raw(`"${entry.column}"`)} = NULL
      WHERE ${sql.raw(`"${entry.filter}"`)} = ${userId}
    `);
  }
  for (const entry of USER_SCOPED_PURGE_TABLES) {
    await tx.execute(sql`
      DELETE FROM ${sql.raw(`"${entry.table}"`)}
      WHERE ${sql.raw(`"${entry.filter}"`)} = ${userId}
    `);
  }
}

/**
 * User- or operator-initiated disconnect. Deletes the user's Spotify data
 * at once: Spotify's Developer Terms allow five days, and nothing here
 * needs the row afterwards. The `spotify.connect.revoked` log line is the
 * audit trail. Safe to repeat.
 */
export async function disconnectSpotify(
  userId: string,
  reason: string,
): Promise<void> {
  await db.transaction((tx) => deleteUserSpotifyData(tx, userId));
  log.info(
    {
      event: 'spotify.connect.revoked',
      userId,
      reason,
      purgedColumns: USER_SCOPED_PURGE_COLUMNS.length,
      purgedTables: USER_SCOPED_PURGE_TABLES.length,
    },
    'Spotify connection revoked',
  );
}

/**
 * How long a connection the user removed on Spotify's side stays on file.
 * We learn of it when a token refresh is refused, and keep the row this
 * long so that reconnecting straight away keeps the user's playlist links.
 * Inside Spotify's five-day deletion limit, with a missed nightly run to
 * spare.
 */
const REVOKED_RETENTION_DAYS = 3;

/** Delete the Spotify data of every user whose connection was revoked
 *  longer ago than the retention window. Run nightly. */
export async function purgeRevokedSpotifyUsers(): Promise<number> {
  const cutoff = sql`now() - make_interval(days => ${REVOKED_RETENTION_DAYS})`;
  const due = await db
    .select({ userId: userSpotifyTokens.userId })
    .from(userSpotifyTokens)
    .where(
      and(
        isNotNull(userSpotifyTokens.revokedAt),
        lt(userSpotifyTokens.revokedAt, cutoff),
      ),
    );
  let purged = 0;
  for (const { userId } of due) {
    await db.transaction(async (tx) => {
      // Lock and re-check: the user may have reconnected since the scan.
      const [still] = await tx
        .select({ userId: userSpotifyTokens.userId })
        .from(userSpotifyTokens)
        .where(
          and(
            eq(userSpotifyTokens.userId, userId),
            lt(userSpotifyTokens.revokedAt, cutoff),
          ),
        )
        .for('update');
      if (!still) return;
      await deleteUserSpotifyData(tx, userId);
      purged += 1;
    });
  }
  return purged;
}
