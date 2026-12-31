/**
 * How many accounts the morning health check counts as open on test purchases.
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
const open = async () => (await checkTestPurchases()).detail?.open as number;

describe('checkTestPurchases', () => {
  before(cleanup);
  after(cleanup);

  it('counts the App Store test purchases that still open the app', async () => {
    const start = await open();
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
    ].map((row, i) => ({ ...row, userId: id(i) }));
    await db.insert(users).values(rows.map(({ userId }) => ({ id: userId, email: `${userId}@example.test` })));
    await db.insert(userSubscriptions).values(rows);
    assert.equal((await open()) - start, 2);
  });
});
