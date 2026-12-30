/**
 * The subscription against Postgres: what a locked account can and can't do,
 * the test purchases, and one subscription for the website and the phone.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/subscription.integration.test.ts
 */

import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq, like } from 'drizzle-orm';
import { db, shows, userSubscriptions } from '@showbook/db';
import { SubscriptionRequiredError } from '../subscription';
import { userHasFeature } from '../user-access';
import {
  callerFor,
  cleanupByPrefix,
  createTestShow,
  createTestUser,
  createTestVenue,
  fakeUuid,
} from './_test-helpers';

const PREFIX = 'a1b50001';
const VENUE = fakeUuid(PREFIX, 'venue');
const VENUE_NAME = `${PREFIX} Hall`;
const DAY_MS = 86_400_000;
const user = (name: string) => `${PREFIX}-${name}`;
const saved = { ...process.env };

/** A theatre show, so no artist lookup runs. */
const PLAY = {
  kind: 'theatre' as const,
  headliner: { name: 'A Play' },
  venue: { name: VENUE_NAME, city: 'NYC' },
  date: '2020-02-02',
};
const rowsOf = (userId: string) =>
  db.select().from(userSubscriptions).where(eq(userSubscriptions.userId, userId));

async function cleanup() {
  await db.delete(shows).where(like(shows.userId, `${PREFIX}%`));
  await cleanupByPrefix(PREFIX);
}

before(async () => {
  await cleanup();
  await createTestVenue({ id: VENUE, name: VENUE_NAME, city: 'NYC', stateRegion: 'NY' });
});
after(cleanup);
beforeEach(() => {
  process.env.BILLING_MODE = 'test';
});
afterEach(() => {
  process.env = { ...saved };
});

describe('the paywall', () => {
  it('locks nothing while it is off', async () => {
    process.env.BILLING_MODE = 'off';
    await createTestUser(user('off'));
    const caller = callerFor(user('off'));
    assert.deepEqual(await caller.shows.list({}), []);
    assert.equal(await caller.subscription.status(), null);
    await assert.rejects(
      caller.subscription.testSubscribe({ period: 'monthly', store: 'stripe' }),
      /nothing to subscribe to/,
    );
  });

  it('refuses reading and adding, and still lets the account leave', async () => {
    const id = user('locked');
    await createTestUser(id);
    await createTestShow({ id: fakeUuid(PREFIX, 'locked'), userId: id, venueId: VENUE });
    const caller = callerFor(id);
    await assert.rejects(caller.shows.list({}), SubscriptionRequiredError);
    await assert.rejects(caller.shows.create(PLAY), SubscriptionRequiredError);
    assert.equal(await userHasFeature(id, 'gmail'), false);
    assert.equal((await caller.subscription.status())?.state, 'none');
    await caller.account.access();
    await caller.shows.deleteAll();
    assert.equal((await db.select().from(shows).where(eq(shows.userId, id))).length, 0);
  });
});

describe('test purchases', () => {
  it('goes from the trial through every state, and keeps the shows', async () => {
    const id = user('buyer');
    await createTestUser(id);
    const { shows: mine, subscription } = callerFor(id);
    const after = async (event: Parameters<typeof subscription.testEvent>[0]['event']) => {
      await subscription.testEvent({ event });
      return (await subscription.status())?.state;
    };
    await assert.rejects(subscription.testEvent({ event: 'cancel' }), /no test subscription/);

    await subscription.testSubscribe({ period: 'monthly', store: 'stripe' });
    const trial = await subscription.status();
    assert.equal(trial?.state, 'trial');
    const days = (new Date(trial!.endsAt!).getTime() - Date.now()) / DAY_MS;
    assert.ok(days > 13.9 && days <= 14);
    await mine.create(PLAY);
    await assert.rejects(
      subscription.testSubscribe({ period: 'yearly', store: 'app_store' }),
      /already has Showbook/,
    );

    assert.equal(await after('trial_ends'), 'active');
    assert.equal(await after('cancel'), 'cancelled');
    assert.equal(await after('resume'), 'active');
    assert.equal(await after('payment_failed'), 'unpaid');
    assert.equal(await after('payment_fixed'), 'active');
    assert.equal(await after('end'), 'ended');
    await assert.rejects(mine.list({}), SubscriptionRequiredError);

    // Coming back: no second trial, and the show is still there.
    await subscription.testSubscribe({ period: 'yearly', store: 'stripe' });
    assert.equal((await subscription.status())?.state, 'active');
    assert.equal((await mine.list({})).length, 1);
    const [row] = await rowsOf(id);
    assert.equal(row?.productId, 'showbook_yearly');
    assert.ok(row!.expiresAt.getTime() > Date.now() + 360 * DAY_MS);
  });

  it('locks at once when the first charge fails, and offers no second purchase', async () => {
    const id = user('badcard');
    await createTestUser(id);
    const { subscription } = callerFor(id);
    await subscription.testSubscribe({ period: 'monthly', store: 'app_store' });
    await subscription.testEvent({ event: 'payment_failed' });
    assert.equal((await subscription.status())?.state, 'unpaid');
    await assert.rejects(
      subscription.testSubscribe({ period: 'monthly', store: 'app_store' }),
      /already has Showbook/,
    );
  });

  it('leaves a real subscription alone', async () => {
    const id = user('real');
    await createTestUser(id);
    await db.insert(userSubscriptions).values({
      userId: id,
      store: 'app_store',
      sandbox: false,
      productId: 'showbook_monthly',
      periodStartedAt: new Date(),
      expiresAt: new Date(Date.now() + DAY_MS),
    });
    await assert.rejects(
      callerFor(id).subscription.testEvent({ event: 'end' }),
      /no test subscription/,
    );
  });
});

describe('one subscription for the website and the phone', () => {
  it('opens both, whichever one it was bought on, and nobody else', async () => {
    const id = user('both');
    const other = user('stranger');
    await createTestUser(id);
    await createTestUser(other);
    // A signed-in browser and a signed-in phone for the same account.
    const web = callerFor(id);
    const phone = callerFor(id);

    for (const [buyer, reader, store] of [
      [phone, web, 'app_store'],
      [web, phone, 'stripe'],
    ] as const) {
      await assert.rejects(reader.shows.list({}), SubscriptionRequiredError);
      await buyer.subscription.testSubscribe({ period: 'monthly', store });
      assert.deepEqual(await reader.shows.list({}), []);
      assert.deepEqual((await reader.subscription.status())?.stores, [store]);
      await assert.rejects(callerFor(other).shows.list({}), SubscriptionRequiredError);
      await reader.subscription.testEvent({ event: 'end' });
      await assert.rejects(buyer.shows.list({}), SubscriptionRequiredError);
    }
    // Each store kept its own row.
    assert.deepEqual((await rowsOf(id)).map((r) => r.store).sort(), ['app_store', 'stripe']);
  });
});

describe('editing a show', () => {
  it('keeps where the show came from', async () => {
    process.env.BILLING_MODE = 'off';
    const id = user('refs');
    await createTestUser(id);
    const caller = callerFor(id);
    const sourceRefs = { setlistfm: { setlistId: 'abc' } };
    const made = await caller.shows.create({ ...PLAY, sourceRefs });
    const edited = await caller.shows.update({ ...PLAY, showId: made!.id, notes: 'Good' });
    assert.deepEqual(edited?.sourceRefs, sourceRefs);
  });
});
