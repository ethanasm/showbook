/**
 * How many accounts the morning health check counts with a running test purchase.
 * Other files add rows to the same table, so this compares with the count before.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { like } from 'drizzle-orm';
import { db, users, userSubscriptions } from '@showbook/db';
import { checkTestPurchases } from '../health-check/checks';

const PREFIX = 'eea0061c';
const id = (n: number) => `${PREFIX}-1111-4111-8111-11111111111${n}`;
const hours = (n: number) => new Date(Date.now() + n * 3_600_000);
const cleanup = () => db.delete(users).where(like(users.id, `${PREFIX}%`));
const count = async () => (await checkTestPurchases()).detail?.count as number;

describe('checkTestPurchases', () => {
  before(cleanup);
  after(cleanup);

  it('counts the App Store test purchases that still run, of accounts that pay for nothing', async () => {
    const start = await count();
    const sub = {
      store: 'app_store' as const,
      sandbox: true,
      productId: 'showbook_monthly',
      periodStartedAt: hours(-48),
      expiresAt: hours(1),
    };
    const rows = [
      sub,
      // Due to renew, so open for a day more.
      { ...sub, expiresAt: hours(-23) },
      { ...sub, expiresAt: hours(-25) },
      { ...sub, expiresAt: hours(-1), willRenew: false },
      { ...sub, expiresAt: hours(-1), paymentFailedAt: hours(-1) },
      { ...sub, sandbox: false },
      { ...sub, store: 'stripe' as const },
      // Also pays for real, below.
      sub,
    ].map((row, i) => ({ ...row, userId: id(i) }));
    await db.insert(users).values(rows.map(({ userId }) => ({ id: userId, email: `${userId}@example.test` })));
    await db.insert(userSubscriptions).values(rows);
    // The second one paid for real too, but that ended.
    const real = { ...sub, store: 'stripe' as const, sandbox: false };
    await db.insert(userSubscriptions).values([
      { ...real, userId: id(1), expiresAt: hours(-30) },
      { ...real, userId: id(7) },
    ]);
    assert.equal((await count()) - start, 2);
  });
});
