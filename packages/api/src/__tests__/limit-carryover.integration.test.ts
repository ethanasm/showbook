/**
 * Deleting an account and signing up again keeps the day's limits. Run like
 * the other integration tests in this folder.
 */
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { accounts, db, pgClient, users } from '@showbook/db';
import { like, sql } from 'drizzle-orm';

import { enforceLLMCallQuota, ensureReady } from '../budget';
import { runAsUser } from '../cost-actor';
import { isDailyLimitError } from '../daily-limit';
import { identityHashes } from '../identity-hashes';
import { restoreLimitsOfNewUser } from '../limit-carryover';
import { chargePaidCall, takeTicketmasterCall, userDailyUsage } from '../spend';
import { dailySpendReport, pruneOldSpendCounters } from '../spend-report';
import { callerFor, withTimeout } from './_test-helpers';

const PREFIX = `carry-${Date.now().toString(36)}`;
const ENV = [
  'TOKEN_KEY',
  'SHOWBOOK_MAX_USERS',
  'GOOGLE_PLACES_DAILY_USD_LIMIT',
  'SHOWBOOK_PLACES_DETAILS_PER_DAY',
  'SHOWBOOK_TM_CALLS_PER_USER_PER_DAY',
  'SHOWBOOK_TM_DAILY_QUOTA',
] as const;
const saved = ENV.map((k) => process.env[k]);

type Row = { key: string; value: string };
const kept = async () =>
  (await db.execute(
    sql`SELECT key, value FROM mcpbg_counters WHERE starts_with(key, 'deleted:')`,
  )) as unknown as Row[];

async function signUp(id: string, email: string, provider: string, sub: string): Promise<string> {
  const userId = `${PREFIX}-${id}`;
  await db.insert(users).values({ id: userId, email: `${PREFIX}-${email}@test.local` });
  await db
    .insert(accounts)
    .values({ userId, type: 'oauth', provider, providerAccountId: `${PREFIX}-${sub}` });
  await restoreLimitsOfNewUser(db, userId);
  return userId;
}
const remove = (userId: string) => callerFor(userId).account.delete({ confirmation: 'DELETE' });
const lookUp = (userId: string) => runAsUser({ userId }, () => chargePaidCall('places.details'));

describe('daily limits after deleting an account', () => {
  before(async () => {
    process.env.TOKEN_KEY = '0'.repeat(64);
    // Counters for everyone, which other runs today have used too.
    process.env.SHOWBOOK_MAX_USERS = '1000000';
    process.env.GOOGLE_PLACES_DAILY_USD_LIMIT = '1000000';
    process.env.SHOWBOOK_TM_DAILY_QUOTA = '1000000';
    process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '2';
    process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY = '1';
    assert.ok(await ensureReady());
  });
  beforeEach(async () => {
    await db.execute(sql`DELETE FROM mcpbg_counters WHERE starts_with(key, 'deleted:')`);
  });
  after(async () =>
    withTimeout(20_000, async () => {
      ENV.forEach((k, i) => {
        if (saved[i] === undefined) delete process.env[k];
        else process.env[k] = saved[i];
      });
      await db.delete(users).where(like(users.id, `${PREFIX}%`));
      await db.execute(
        sql`DELETE FROM mcpbg_counters WHERE key LIKE ${`%${PREFIX}%`} OR starts_with(key, 'deleted:')`,
      );
      await pgClient.end({ timeout: 5 });
    }),
  );

  it('keeps every limit for the same sign-in, through a second round', async () => {
    const first = await signUp('a1', 'a', 'google', 'a');
    await lookUp(first);
    await lookUp(first);
    assert.equal(await runAsUser({ userId: first }, takeTicketmasterCall), true);
    await enforceLLMCallQuota(first, 1);
    const spent = (await userDailyUsage(first)).spentUsd;
    assert.ok(spent > 0);
    await remove(first);

    const second = await signUp('a2', 'a', 'google', 'a');
    assert.equal((await userDailyUsage(second)).spentUsd, spent);
    await assert.rejects(lookUp(second), isDailyLimitError);
    assert.equal(await runAsUser({ userId: second }, takeTicketmasterCall), false);
    await assert.rejects(enforceLLMCallQuota(second, 1), isDailyLimitError);
    await remove(second);

    const third = await signUp('a3', 'a', 'google', 'a');
    assert.equal((await userDailyUsage(third)).spentUsd, spent);
  });

  it('recognises the email or the sign-in alone, and nobody else', async () => {
    const first = await signUp('b1', 'b', 'google', 'b');
    await lookUp(first);
    const { spentUsd } = await userDailyUsage(first);
    await remove(first);

    const sameEmail = await signUp('b2', 'b', 'apple', 'b-apple');
    const sameSignIn = await signUp('b3', 'b-renamed', 'google', 'b');
    const stranger = await signUp('b4', 'c', 'google', 'c');
    assert.equal((await userDailyUsage(sameEmail)).spentUsd, spentUsd);
    assert.equal((await userDailyUsage(sameSignIn)).spentUsd, spentUsd);
    assert.equal((await userDailyUsage(stranger)).spentUsd, 0);
  });

  it('stops work that was still running for the deleted account', async () => {
    const userId = await signUp('d1', 'd', 'google', 'd');
    await runAsUser({ userId }, async () => {
      await chargePaidCall('places.details');
      await remove(userId);
      await assert.rejects(chargePaidCall('places.details'), isDailyLimitError);
      assert.equal(await takeTicketmasterCall(), false);
    });
  });

  it('keeps hashes and counts only, until the counters end', async () => {
    const userId = await signUp('e1', 'e', 'google', 'e');
    await lookUp(userId);
    const trialHashes = await identityHashes(db, userId, 'used-trial');
    await remove(userId);

    const rows = await kept();
    assert.ok(rows.length > 0);
    for (const { key } of rows) {
      assert.match(key, /^deleted:[0-9a-f]{64}:mcpbg:\w+:user=\*:\d+$/);
      assert.ok(!trialHashes.some((hash) => key.includes(hash)));
    }
    // The operator's report doesn't list them as people.
    const report = await dailySpendReport();
    assert.ok(!report.users.some((u) => u.userId.includes('*')));

    await pruneOldSpendCounters();
    assert.equal((await kept()).length, rows.length);
    await db.execute(sql`
      UPDATE mcpbg_counters SET expires_at = now() - interval '1 second' WHERE starts_with(key, 'deleted:')
    `);
    // Expired but not deleted yet: no longer counts.
    const back = await signUp('e2', 'e', 'google', 'e');
    assert.equal((await userDailyUsage(back)).spentUsd, 0);
    await pruneOldSpendCounters();
    assert.equal((await kept()).length, 0);
  });

  it('still deletes the account and signs up when the limits cannot be kept', async () => {
    const userId = await signUp('f1', 'f', 'google', 'f');
    await lookUp(userId);
    const key = process.env.TOKEN_KEY;
    const { __resetKeyCacheForTests } = await import('../crypto');
    try {
      delete process.env.TOKEN_KEY;
      __resetKeyCacheForTests();
      assert.deepEqual(await remove(userId), { deleted: true });
      await signUp('f2', 'f', 'google', 'f');
    } finally {
      process.env.TOKEN_KEY = key;
      __resetKeyCacheForTests();
    }
    assert.equal((await kept()).length, 0);
  });
});
