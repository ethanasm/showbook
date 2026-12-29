/**
 * SI-10 — integration test for the nightly Spotify revoked-connection
 * purge: a connection revoked over 2 days ago loses the token row and the
 * user's other Spotify data, one revoked yesterday stays, and a live one
 * stays.
 *
 * Run with:
 *   pnpm --filter @showbook/jobs test:integration
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  db,
  users,
  userSpotifyTokens,
} from '@showbook/db';
import { eq, like } from 'drizzle-orm';
import { encrypt } from '@showbook/api';
import { runSpotifyPurgeRevokedTokens } from '../spotify-purge-revoked-tokens';

const PREFIX = 'si10p042';

const USER_OLD_REVOKED = `${PREFIX}-1111-4111-8111-111111111111`;
const USER_RECENT_REVOKED = `${PREFIX}-2222-4222-8222-222222222222`;
const USER_LIVE = `${PREFIX}-3333-4333-8333-333333333333`;

async function cleanup(): Promise<void> {
  const p = `${PREFIX}%`;
  await db.delete(userSpotifyTokens).where(like(userSpotifyTokens.userId, p));
  await db.delete(users).where(like(users.id, p));
}

async function seedTokensWithRevokedAt(opts: {
  userId: string;
  revokedDaysAgo: number | null;
  spotifyEnabled?: boolean;
}): Promise<void> {
  await db.insert(users).values({
    id: opts.userId,
    name: `User ${opts.userId.slice(0, 6)}`,
    email: `${opts.userId.slice(0, 6)}@test.local`,
    spotifyEnabled: opts.spotifyEnabled ?? true,
  });
  await db.insert(userSpotifyTokens).values({
    userId: opts.userId,
    accessTokenEnc: 'AAAA',
    refreshTokenEnc: 'BBBB',
    scope: 'user-read-private',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    spotifyUserId: `spotify_${opts.userId.slice(0, 8)}`,
    revokedAt:
      opts.revokedDaysAgo === null
        ? null
        : new Date(Date.now() - opts.revokedDaysAgo * 24 * 60 * 60 * 1000),
  });
}

describe('SI-10 — runSpotifyPurgeRevokedTokens', () => {
  before(cleanup);
  after(cleanup);
  beforeEach(cleanup);

  it('deletes the data of a user who revoked more than 2 days ago', async () => {
    await seedTokensWithRevokedAt({
      userId: USER_OLD_REVOKED,
      revokedDaysAgo: 4,
    });
    await seedTokensWithRevokedAt({
      userId: USER_RECENT_REVOKED,
      revokedDaysAgo: 1,
    });
    await seedTokensWithRevokedAt({
      userId: USER_LIVE,
      revokedDaysAgo: null,
    });

    const playlists = { '2026': 'playlist-1' };
    await db
      .update(users)
      .set({ spotifyYearPlaylists: playlists })
      .where(like(users.id, `${PREFIX}%`));

    const summary = await runSpotifyPurgeRevokedTokens();
    assert.equal(summary.rowsDeleted, 1);

    const after = await db
      .select({ id: users.id, playlists: users.spotifyYearPlaylists })
      .from(users)
      .where(like(users.id, `${PREFIX}%`));
    const byId = new Map(after.map((r) => [r.id, r.playlists]));
    assert.equal(byId.get(USER_OLD_REVOKED), null);
    assert.deepEqual(byId.get(USER_RECENT_REVOKED), playlists);
    assert.deepEqual(byId.get(USER_LIVE), playlists);

    const remaining = await db
      .select({ userId: userSpotifyTokens.userId })
      .from(userSpotifyTokens)
      .where(like(userSpotifyTokens.userId, `${PREFIX}%`));
    const ids = remaining.map((r) => r.userId).sort();
    assert.deepEqual(ids, [USER_RECENT_REVOKED, USER_LIVE].sort());
  });

  it('deletes a connection whose Spotify switch is off', async () => {
    await seedTokensWithRevokedAt({
      userId: USER_LIVE,
      revokedDaysAgo: null,
      spotifyEnabled: false,
    });
    assert.equal((await runSpotifyPurgeRevokedTokens()).rowsDeleted, 1);
  });

  it('notices a removal by a user who turned Spotify off, and then deletes', async () => {
    const env = {
      TOKEN_KEY: 'b'.repeat(64),
      SPOTIFY_CLIENT_ID: 'id',
      SPOTIFY_CLIENT_SECRET: 'secret',
    };
    const origEnv = Object.keys(env).map((name) => [name, process.env[name]] as const);
    const origFetch = globalThis.fetch;
    Object.assign(process.env, env);
    let refreshes = 0;
    globalThis.fetch = (async () => {
      refreshes += 1;
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }) as typeof fetch;
    try {
      await seedTokensWithRevokedAt({ userId: USER_LIVE, revokedDaysAgo: null });
      await db.update(users).set({ spotifyOn: false }).where(eq(users.id, USER_LIVE));
      const mine = eq(userSpotifyTokens.userId, USER_LIVE);
      await db
        .update(userSpotifyTokens)
        .set({ expiresAt: new Date(Date.now() - 1000), refreshTokenEnc: encrypt('r') })
        .where(mine);

      assert.equal((await runSpotifyPurgeRevokedTokens()).rowsDeleted, 0);
      assert.equal(refreshes, 1);
      const [row] = await db.select().from(userSpotifyTokens).where(mine);
      assert.ok(row!.revokedAt);

      await db
        .update(userSpotifyTokens)
        .set({ revokedAt: new Date(Date.now() - 3 * 24 * 60 * 60_000) })
        .where(mine);
      assert.equal((await runSpotifyPurgeRevokedTokens()).rowsDeleted, 1);
      assert.equal(refreshes, 1);
    } finally {
      globalThis.fetch = origFetch;
      for (const [name, value] of origEnv) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it('clears leftovers on an account with no connection', async () => {
    await seedTokensWithRevokedAt({ userId: USER_LIVE, revokedDaysAgo: null });
    await seedTokensWithRevokedAt({ userId: USER_OLD_REVOKED, revokedDaysAgo: null });
    await db.delete(userSpotifyTokens).where(eq(userSpotifyTokens.userId, USER_OLD_REVOKED));
    const playlists = { '2026': 'playlist-1' };
    await db
      .update(users)
      .set({ spotifyYearPlaylists: playlists })
      .where(like(users.id, `${PREFIX}%`));

    assert.equal((await runSpotifyPurgeRevokedTokens()).rowsDeleted, 0);
    const rows = await db
      .select({ id: users.id, playlists: users.spotifyYearPlaylists })
      .from(users)
      .where(like(users.id, `${PREFIX}%`));
    const byId = new Map(rows.map((r) => [r.id, r.playlists]));
    assert.equal(byId.get(USER_OLD_REVOKED), null);
    assert.deepEqual(byId.get(USER_LIVE), playlists);
  });

  it('returns rowsDeleted=0 when no rows qualify', async () => {
    await seedTokensWithRevokedAt({
      userId: USER_RECENT_REVOKED,
      revokedDaysAgo: 1,
    });
    await seedTokensWithRevokedAt({
      userId: USER_LIVE,
      revokedDaysAgo: null,
    });

    const summary = await runSpotifyPurgeRevokedTokens();
    assert.equal(summary.rowsDeleted, 0);
  });

  it('deletes ALL old rows when multiple qualify', async () => {
    const extraOldId = `${PREFIX}-4444-4444-8444-444444444444`;
    await seedTokensWithRevokedAt({
      userId: USER_OLD_REVOKED,
      revokedDaysAgo: 4,
    });
    await seedTokensWithRevokedAt({
      userId: extraOldId,
      revokedDaysAgo: 90,
    });
    await seedTokensWithRevokedAt({
      userId: USER_LIVE,
      revokedDaysAgo: null,
    });

    const summary = await runSpotifyPurgeRevokedTokens();
    assert.equal(summary.rowsDeleted, 2);

    const remaining = await db
      .select({ userId: userSpotifyTokens.userId })
      .from(userSpotifyTokens)
      .where(like(userSpotifyTokens.userId, `${PREFIX}%`));
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0]!.userId, USER_LIVE);
  });
});

