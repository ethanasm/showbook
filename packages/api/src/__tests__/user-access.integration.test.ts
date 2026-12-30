/**
 * Operator-controlled access against real Postgres: the approved flag, the
 * per-user Gmail and Spotify switches with their platform limits, the admin
 * procedures that set them, and the spend report the admin list and the
 * morning health email read.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/user-access.integration.test.ts
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { db, pgClient, users } from '@showbook/db';
import { eq, like, sql } from 'drizzle-orm';

import { runAsUser } from '../cost-actor';
import { isDailyLimitError } from '../daily-limit';
import { chargePaidCall, skuPriceMicros, spendCounterKeys } from '../spend';
import { dailySpendReport, pruneOldSpendCounters } from '../spend-report';
import { ensureFreshUserToken, getConnectionStatus } from '../spotify-tokens';
import { featureCounts, getUserAccess, isUserActive, userHasFeature } from '../user-access';
import { callerFor, createTestUser, withTimeout } from './_test-helpers';

const PREFIX = `accessit-${Date.now().toString(36)}`;
const ADMIN = `${PREFIX}-admin`;
const ALICE = `${PREFIX}-alice`;
const BOB = `${PREFIX}-bob`;

const ENV = [
  'ADMIN_EMAILS',
  'SHOWBOOK_USER_DAILY_BUDGET_USD',
  'SHOWBOOK_MAX_USERS',
  'SHOWBOOK_GMAIL_MAX_USERS',
  'SHOWBOOK_SPOTIFY_MAX_USERS',
  'SHOWBOOK_COST_EXEMPT_EMAILS',
] as const;
const saved = new Map<string, string | undefined>();
const ORIGINAL_FETCH = globalThis.fetch;

async function cleanup(): Promise<void> {
  await db.delete(users).where(like(users.id, `${PREFIX}%`));
  await db.execute(sql`DELETE FROM mcpbg_counters WHERE key LIKE ${`%${PREFIX}%`}`);
}

async function codeOf(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof TRPCError) return err.code;
    throw err;
  }
  return 'OK';
}

function utcDaysAgo(n: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d;
}

describe('operator-controlled access on Postgres', () => {
  before(async () =>
    withTimeout(45_000, async () => {
      for (const k of ENV) saved.set(k, process.env[k]);
      await cleanup();
      await createTestUser(ADMIN);
      await createTestUser(ALICE);
      await createTestUser(BOB);
      // Create the counter table if this is the first budget call in the run.
      await runAsUser({ userId: ADMIN, exempt: true }, () => chargePaidCall('places.photo'));
    }),
  );

  beforeEach(async () => {
    for (const k of ENV) delete process.env[k];
    process.env.ADMIN_EMAILS = `${ADMIN}@test.local`;
    // Keep the persistent deployment backstop out of the way.
    process.env.SHOWBOOK_MAX_USERS = '1000000';
    // Keep both limits out of the way of whatever else this database holds;
    // the limit test sets its own.
    process.env.SHOWBOOK_SPOTIFY_MAX_USERS = '1000000';
    process.env.SHOWBOOK_GMAIL_MAX_USERS = '1000000';
    globalThis.fetch = ORIGINAL_FETCH;
    // A new account's state: approved, Gmail on, Spotify off.
    await db
      .update(users)
      .set({ approved: true, gmailEnabled: true, spotifyEnabled: false })
      .where(like(users.id, `${PREFIX}%`));
  });

  after(async () =>
    withTimeout(45_000, async () => {
      for (const k of ENV) {
        const v = saved.get(k);
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      globalThis.fetch = ORIGINAL_FETCH;
      await cleanup();
      await pgClient.end({ timeout: 5 });
    }),
  );

  it('a new account is approved, with Gmail on and Spotify off', async () => {
    const fresh = `${PREFIX}-fresh`;
    // Column defaults only: what a real first sign-in inserts.
    await db.insert(users).values({ id: fresh, email: `${fresh}@test.local` });
    assert.deepEqual(await getUserAccess(fresh), {
      approved: true,
      gmail: true,
      spotify: false,
      appleMusic: false,
    });
    assert.deepEqual(await getUserAccess(ALICE), {
      approved: true,
      gmail: true,
      spotify: false,
      appleMusic: false,
    });
    assert.equal(await isUserActive(ALICE), true);
    assert.equal(await userHasFeature(ALICE, 'gmail'), true);
    assert.equal(await userHasFeature(ALICE, 'spotify'), false);
    assert.equal(await getUserAccess(`${PREFIX}-nobody`), null);
    assert.equal(await isUserActive(`${PREFIX}-nobody`), false);
    assert.deepEqual(await callerFor(ALICE).account.access(), {
      gmail: true,
      spotify: false,
      appleMusic: false,
      music: {
        spotify: { available: false, on: true },
        appleMusic: { available: false, on: true },
      },
      appleMusicPlaylistsPublic: true,
    });
  });

  it('refuses the Gmail procedures once an admin turns the switch off, and admits them with it', async () => {
    // Gmail is stubbed: nothing here may reach Google.
    let gmailCalls = 0;
    globalThis.fetch = (async () => {
      gmailCalls++;
      return new Response(JSON.stringify({ messages: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const collect = () => callerFor(ALICE).enrichment.gmailCollectMessages({ accessToken: 'x' });
    await callerFor(ADMIN).admin.setUserFeature({ userId: ALICE, feature: 'gmail', enabled: false });
    assert.equal(await userHasFeature(ALICE, 'gmail'), false);
    assert.equal(await codeOf(collect), 'FORBIDDEN');
    assert.equal(gmailCalls, 0, 'refused before any Gmail request');

    await callerFor(ADMIN).admin.setUserFeature({ userId: ALICE, feature: 'gmail', enabled: true });
    assert.equal(await userHasFeature(ALICE, 'gmail'), true);
    assert.equal(await codeOf(collect), 'PRECONDITION_FAILED', 'not agreed to a scan yet');
    assert.equal(gmailCalls, 0);
    await callerFor(ALICE).preferences.acceptGmailScan();
    assert.equal(await codeOf(collect), 'OK');
    assert.ok(gmailCalls > 0, 'the procedure ran');
  });

  it('with the Spotify switch off the account reads as not connected and cannot export', async () => {
    assert.equal(await ensureFreshUserToken(ALICE), null);
    assert.deepEqual(await getConnectionStatus(ALICE), { connected: false });
    assert.deepEqual(await callerFor(ALICE).spotify.connectionStatus(), {
      connected: false,
      enabled: false,
    });
    assert.equal(
      await codeOf(() =>
        callerFor(ALICE).spotify.createHypePlaylist({
          showId: '11111111-1111-4111-8111-111111111111',
        }),
      ),
      'FORBIDDEN',
    );
    assert.equal(
      await codeOf(() => callerFor(ALICE).spotifyImport.listFollowed({})),
      'FORBIDDEN',
    );

    await callerFor(ADMIN).admin.setUserFeature({ userId: ALICE, feature: 'spotify', enabled: true });
    assert.deepEqual(await callerFor(ALICE).spotify.connectionStatus(), {
      connected: false,
      enabled: true,
    });
  });

  it('concurrent switch-ons cannot both take the last place', async () => {
    const admin = callerFor(ADMIN);
    const racers = Array.from({ length: 6 }, (_, i) => `${PREFIX}-racer-${i}`);
    for (const id of racers) await createTestUser(id);
    // Same retry as the boundary test below: the count is deployment-wide.
    let clean = false;
    for (let attempt = 0; attempt < 5 && !clean; attempt++) {
      await db.update(users).set({ spotifyEnabled: false }).where(like(users.id, `${PREFIX}%`));
      const before = (await featureCounts()).spotify.enabled;
      process.env.SHOWBOOK_SPOTIFY_MAX_USERS = String(before + 1);
      const codes = await Promise.all(
        racers.map((userId) =>
          codeOf(() => admin.admin.setUserFeature({ userId, feature: 'spotify', enabled: true })),
        ),
      );
      if ((await featureCounts()).spotify.enabled - before !== codes.filter((c) => c === 'OK').length) {
        continue; // another file moved the count mid-race
      }
      assert.equal(codes.filter((c) => c === 'OK').length, 1, `codes: ${codes.join(',')}`);
      assert.equal(codes.filter((c) => c === 'CONFLICT').length, racers.length - 1);
      clean = true;
    }
    assert.ok(clean, 'the race ran once without the count moving');
  });

  it('the switch-on waits for the feature lock, so the count and the write are serialized', async () => {
    // In-process calls rarely overlap closely enough to show the race, so
    // this checks the mechanism: while another session holds the lock, the
    // update does not complete.
    process.env.SHOWBOOK_SPOTIFY_MAX_USERS = '1000000';
    await db.update(users).set({ spotifyEnabled: false }).where(eq(users.id, BOB));
    const holder = await pgClient.reserve();
    try {
      await holder`select pg_advisory_lock(hashtext('showbook.feature_limit.spotify'))`;
      let done = false;
      const pending = callerFor(ADMIN)
        .admin.setUserFeature({ userId: BOB, feature: 'spotify', enabled: true })
        .then(() => {
          done = true;
        });
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(done, false, 'the update ran while the lock was held');
      await holder`select pg_advisory_unlock(hashtext('showbook.feature_limit.spotify'))`;
      await pending;
      assert.equal(done, true);
      assert.equal(await userHasFeature(BOB, 'spotify'), true);
    } finally {
      holder.release();
    }
  });

  it('refuses to switch a feature on past its limit, and counts what is on', async () => {
    const admin = callerFor(ADMIN);
    const setSpotify = (userId: string, enabled: boolean) =>
      admin.admin.setUserFeature({ userId, feature: 'spotify', enabled });

    // The count is deployment-wide and other test files add and remove
    // Spotify users in their own setup, so the exact-boundary sequence is
    // retried if the count moved under it.
    let clean = false;
    for (let attempt = 0; attempt < 5 && !clean; attempt++) {
      await db
        .update(users)
        .set({ spotifyEnabled: false })
        .where(like(users.id, `${PREFIX}%`));
      const before = (await featureCounts()).spotify.enabled;
      process.env.SHOWBOOK_SPOTIFY_MAX_USERS = String(before + 1);

      // One place left: Alice takes it, Bob is refused.
      if ((await codeOf(() => setSpotify(ALICE, true))) !== 'OK') continue;
      const bob = await codeOf(() => setSpotify(BOB, true));
      const counts = (await featureCounts()).spotify;
      if (bob !== 'CONFLICT' || counts.enabled !== before + 1) continue;
      assert.deepEqual(counts, { enabled: before + 1, limit: before + 1 });
      assert.equal(await userHasFeature(BOB, 'spotify'), false);
      // Re-saving an account that already has it is not a new place.
      assert.equal(await codeOf(() => setSpotify(ALICE, true)), 'OK');
      clean = true;
    }
    assert.ok(clean, 'the boundary sequence ran once without the count moving');

    await assert.rejects(
      (async () => {
        process.env.SHOWBOOK_SPOTIFY_MAX_USERS = '0';
        await setSpotify(BOB, true);
      })(),
      (err: unknown) =>
        err instanceof TRPCError && err.code === 'CONFLICT' && /limit of 0 users/.test(err.message),
    );

    // Turning one off always works, at any limit, and frees the place.
    assert.equal(await codeOf(() => setSpotify(ALICE, false)), 'OK');
    assert.equal(await userHasFeature(ALICE, 'spotify'), false);
    process.env.SHOWBOOK_SPOTIFY_MAX_USERS = '1000000';
    assert.equal(await codeOf(() => setSpotify(BOB, true)), 'OK');
    assert.equal(await userHasFeature(BOB, 'spotify'), true);

    // Gmail has its own limit. Alice already has it, so re-saving passes at
    // a limit of zero; turning it off and on again does not.
    process.env.SHOWBOOK_GMAIL_MAX_USERS = '0';
    const setGmail = (enabled: boolean) =>
      admin.admin.setUserFeature({ userId: ALICE, feature: 'gmail', enabled });
    assert.equal(await codeOf(() => setGmail(true)), 'OK');
    assert.equal(await codeOf(() => setGmail(false)), 'OK');
    assert.equal(await codeOf(() => setGmail(true)), 'CONFLICT');

    assert.equal(
      await codeOf(() =>
        admin.admin.setUserFeature({ userId: `${PREFIX}-nobody`, feature: 'gmail', enabled: true }),
      ),
      'NOT_FOUND',
    );
  });

  it('un-approving cuts the account off on its next request, approving restores it', async () => {
    const admin = callerFor(ADMIN);
    assert.equal(await codeOf(() => callerFor(ALICE).account.access()), 'OK');

    await admin.admin.setUserApproved({ userId: ALICE, approved: false });
    assert.equal(await isUserActive(ALICE), false);
    assert.equal(await codeOf(() => callerFor(ALICE).account.access()), 'UNAUTHORIZED');
    assert.equal(await codeOf(() => callerFor(ALICE).shows.list({})), 'UNAUTHORIZED');
    // Feature switches mean nothing on an un-approved account.
    await db.update(users).set({ spotifyEnabled: true }).where(eq(users.id, ALICE));
    assert.equal(await userHasFeature(ALICE, 'spotify'), false);

    await admin.admin.setUserApproved({ userId: ALICE, approved: true });
    assert.equal(await codeOf(() => callerFor(ALICE).account.access()), 'OK');
  });

  it('an admin cannot un-approve their own account, and non-admins cannot use the procedures', async () => {
    assert.equal(
      await codeOf(() =>
        callerFor(ADMIN).admin.setUserApproved({ userId: ADMIN, approved: false }),
      ),
      'BAD_REQUEST',
    );
    assert.equal(await codeOf(() => callerFor(ALICE).admin.listUsers()), 'FORBIDDEN');
    assert.equal(
      await codeOf(() =>
        callerFor(ALICE).admin.setUserApproved({ userId: BOB, approved: false }),
      ),
      'FORBIDDEN',
    );
    assert.equal(
      await codeOf(() =>
        callerFor(ALICE).admin.setUserFeature({ userId: ALICE, feature: 'spotify', enabled: true }),
      ),
      'FORBIDDEN',
    );
    assert.equal(
      await codeOf(() =>
        callerFor(ADMIN).admin.setUserApproved({ userId: `${PREFIX}-nobody`, approved: true }),
      ),
      'NOT_FOUND',
    );
  });

  it('lists users with today\'s spend, the cap hit and the exempt marker', async () => {
    const photo = skuPriceMicros('places.photo') / 1_000_000;
    // A cap that fits exactly two photo fetches.
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = String(photo * 2);
    process.env.SHOWBOOK_COST_EXEMPT_EMAILS = `${ADMIN}@test.local`;

    const asBob = <T>(fn: () => Promise<T>) => runAsUser({ userId: BOB, exempt: false }, fn);
    await asBob(() => chargePaidCall('places.photo'));
    await asBob(() => chargePaidCall('places.photo'));
    await assert.rejects(
      asBob(() => chargePaidCall('places.photo')),
      (err: unknown) => isDailyLimitError(err),
    );
    await assert.rejects(
      asBob(() => chargePaidCall('places.photo')),
      (err: unknown) => isDailyLimitError(err),
    );

    // The cap-hit marker is written off the refusal path; wait for it.
    let report = await dailySpendReport();
    for (let i = 0; i < 50 && !report.users.find((u) => u.userId === BOB)?.capReached; i++) {
      await new Promise((r) => setTimeout(r, 20));
      report = await dailySpendReport();
    }
    const bobSpend = report.users.find((u) => u.userId === BOB);
    assert.ok(bobSpend, 'bob is in the report');
    assert.equal(bobSpend.capReached, true);
    assert.ok(Math.abs(bobSpend.spentUsd - photo * 2) < 1e-9, `bob spent ${bobSpend.spentUsd}`);
    assert.ok(report.totalUsd >= bobSpend.spentUsd);

    // One marker row however many refusals there were.
    const keys = spendCounterKeys(new Date());
    const marker = await db.execute(
      sql`SELECT value FROM mcpbg_counters WHERE key = ${keys.capHit.prefix + BOB + keys.capHit.suffix}`,
    );
    assert.equal(Number((marker as unknown as Array<{ value: string }>)[0]?.value), 1);

    const list = await callerFor(ADMIN).admin.listUsers();
    assert.equal(list.capUsd, photo * 2);
    assert.equal(list.day, new Date().toISOString().slice(0, 10));
    const bob = list.users.find((u) => u.id === BOB);
    const alice = list.users.find((u) => u.id === ALICE);
    const me = list.users.find((u) => u.id === ADMIN);
    assert.ok(bob && alice && me);
    assert.equal(bob.email, `${BOB}@test.local`);
    assert.equal(bob.capReachedToday, true);
    assert.ok(Math.abs(bob.spentTodayUsd - photo * 2) < 1e-9);
    assert.equal(bob.approved, true);
    assert.equal(bob.exempt, false);
    assert.equal(alice.spentTodayUsd, 0);
    assert.equal(alice.capReachedToday, false);
    assert.equal(me.isSelf, true);
    assert.equal(me.isAdmin, true);
    assert.equal(me.exempt, true);
    assert.equal(bob.isSelf, false);
    delete process.env.SHOWBOOK_SPOTIFY_MAX_USERS;
    delete process.env.SHOWBOOK_GMAIL_MAX_USERS;
    const defaults = await callerFor(ADMIN).admin.listUsers();
    assert.equal(defaults.counts.spotify.limit, 5);
    assert.equal(defaults.counts.gmail.limit, 100);
  });

  it('reports a closed day from its counters and prunes only old ones', async () => {
    const yesterday = utcDaysAgo(1);
    const old = utcDaysAgo(30);
    const insert = async (key: string, value: number, expiresDaysAgo: number) =>
      db.execute(sql`
        INSERT INTO mcpbg_counters (key, value, expires_at)
        VALUES (${key}, ${value}, now() - make_interval(days => ${expiresDaysAgo}))
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at
      `);
    const y = spendCounterKeys(yesterday);
    const o = spendCounterKeys(old);
    await insert(y.userSpend.prefix + ALICE + y.userSpend.suffix, 1_250_000, 0);
    await insert(y.userSpend.prefix + BOB + y.userSpend.suffix, 2_000_000, 0);
    await insert(y.capHit.prefix + BOB + y.capHit.suffix, 1, 0);
    await insert(o.userSpend.prefix + ALICE + o.userSpend.suffix, 500_000, 29);

    const report = await dailySpendReport(yesterday);
    assert.equal(report.day, yesterday.toISOString().slice(0, 10));
    const mine = report.users.filter((u) => u.userId.startsWith(PREFIX));
    assert.deepEqual(mine, [
      { userId: BOB, spentUsd: 2, capReached: true },
      { userId: ALICE, spentUsd: 1.25, capReached: false },
    ]);
    assert.ok(report.totalUsd >= 3.25);

    // Today's report does not see yesterday's rows.
    const today = await dailySpendReport();
    assert.equal(
      today.users.find((u) => u.userId === ALICE)?.spentUsd ?? 0,
      0,
    );

    const pruned = await pruneOldSpendCounters();
    assert.ok(pruned >= 1, `pruned ${pruned}`);
    const left = await db.execute(
      sql`SELECT key FROM mcpbg_counters WHERE key LIKE ${`%${PREFIX}%`}`,
    );
    const keys = (left as unknown as Array<{ key: string }>).map((r) => r.key);
    assert.ok(!keys.includes(o.userSpend.prefix + ALICE + o.userSpend.suffix), 'old row is gone');
    assert.ok(keys.includes(y.userSpend.prefix + ALICE + y.userSpend.suffix), 'yesterday stays');
  });
});
