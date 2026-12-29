/**
 * The stored Apple Music connection. Other modules reach a user's token only
 * through `withAppleMusic`, which also deals with a token Apple has stopped
 * accepting.
 */

import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { child } from '@showbook/observability';
import {
  db,
  showAppleMusicPlaylists,
  userAppleMusicSkippedArtists,
  userAppleMusicTokens,
  users,
} from '@showbook/db';
import { AppleMusicError, AppleMusicUnconfirmedError, getUserStorefront } from './apple-music';
import { decrypt, encrypt } from './crypto';

const log = child({ component: 'api.apple-music-tokens', provider: 'apple_music' });

export interface AppleMusicSession {
  userToken: string;
  storefront: string;
}

/**
 * Check a Music User Token with Apple and store it. Throws an
 * `AppleMusicError` when Apple refuses it.
 */
export async function persistAppleMusicToken(
  userId: string,
  userToken: string,
): Promise<void> {
  const storefront = await getUserStorefront(userToken);
  const row = {
    userTokenEnc: encrypt(userToken),
    storefront,
    updatedAt: new Date(),
  };
  await db
    .insert(userAppleMusicTokens)
    .values({ userId, ...row })
    .onConflictDoUpdate({ target: userAppleMusicTokens.userId, set: row });
  log.info(
    { event: 'apple_music.connect.success', userId, storefront },
    'Apple Music connected',
  );
}

export async function isAppleMusicConnected(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: userAppleMusicTokens.userId })
    .from(userAppleMusicTokens)
    .where(eq(userAppleMusicTokens.userId, userId))
    .limit(1);
  return !!row;
}

/**
 * Delete everything Showbook holds about a user's Apple Music account, and go
 * back to private playlists. The
 * playlists stay in their library: Apple gives no way to delete them.
 */
export async function disconnectAppleMusic(userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    for (const table of [
      userAppleMusicTokens,
      showAppleMusicPlaylists,
      userAppleMusicSkippedArtists,
    ]) {
      await tx.delete(table).where(eq(table.userId, userId));
    }
    // The next account may be another one, whose name nobody agreed to show.
    await tx
      .update(users)
      .set({ appleMusicPlaylistsPublic: false })
      .where(eq(users.id, userId));
  });
  log.info(
    { event: 'apple_music.connect.revoked', userId, reason: 'user_disconnect' },
    'Apple Music disconnected',
  );
}

function refusal(message: string): TRPCError {
  return new TRPCError({ code: 'PRECONDITION_FAILED', message });
}

/**
 * Apple refused a call with 403. Either the user token no longer works, in
 * which case it is deleted so the clients offer to connect again, or it works
 * and the account may not do this, which means no active subscription.
 */
async function explainRefusal(
  userId: string,
  session: AppleMusicSession,
  userTokenEnc: string,
): Promise<TRPCError> {
  try {
    await getUserStorefront(session.userToken);
    return refusal('apple_music_subscription_required');
  } catch (err) {
    if (!(err instanceof AppleMusicError) || err.status !== 403) throw err;
  }
  // Only the token that was refused: the user may have connected again since.
  const deleted = await db
    .delete(userAppleMusicTokens)
    .where(
      and(
        eq(userAppleMusicTokens.userId, userId),
        eq(userAppleMusicTokens.userTokenEnc, userTokenEnc),
      ),
    )
    .returning({ userId: userAppleMusicTokens.userId });
  if (deleted.length === 0) return refusal('apple_music_retry');
  log.info(
    { event: 'apple_music.connect.revoked', userId, reason: '403_from_apple' },
    'Apple Music connection expired',
  );
  return refusal('apple_music_not_connected');
}

/**
 * Run `fn` as the user on Apple Music. Throws `apple_music_not_connected`,
 * `apple_music_subscription_required`, `apple_music_unavailable`, or
 * `apple_music_unconfirmed` for a playlist that may have been made; other
 * errors from `fn` pass through.
 */
export async function withAppleMusic<T>(
  userId: string,
  fn: (session: AppleMusicSession) => Promise<T>,
): Promise<T> {
  const [row] = await db
    .select({
      userTokenEnc: userAppleMusicTokens.userTokenEnc,
      storefront: userAppleMusicTokens.storefront,
    })
    .from(userAppleMusicTokens)
    .where(eq(userAppleMusicTokens.userId, userId))
    .limit(1);
  if (!row) throw refusal('apple_music_not_connected');
  const session = {
    userToken: decrypt(row.userTokenEnc),
    storefront: row.storefront,
  };
  try {
    try {
      return await fn(session);
    } catch (err) {
      if (err instanceof AppleMusicError && err.status === 403) {
        throw await explainRefusal(userId, session, row.userTokenEnc);
      }
      throw err;
    }
  } catch (err) {
    if (!(err instanceof AppleMusicError)) throw err;
    // 401 is our developer token, not the user's connection.
    log.error(
      { err, event: 'apple_music.call.failed', userId, status: err.status },
      'Apple Music call failed',
    );
    if (err instanceof AppleMusicUnconfirmedError) {
      // Not a 5xx, which the mobile app would send again by itself.
      throw new TRPCError({ code: 'CONFLICT', message: 'apple_music_unconfirmed', cause: err });
    }
    throw new TRPCError({
      code: err.status === 429 ? 'TOO_MANY_REQUESTS' : 'BAD_GATEWAY',
      message: 'apple_music_unavailable',
      cause: err,
    });
  }
}
