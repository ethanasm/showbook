/**
 * The subscription without a database: settings, states and who is locked. The
 * paywall itself and the test purchases run against Postgres in
 * `subscription.integration.test.ts`.
 */

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_USER_ID } from '@showbook/shared';
import {
  assertCanCall,
  canUseApp,
  getSubscriptionAccess,
  getSubscriptionStatus,
  signInMark,
  subscriptionOffer,
  SubscriptionRequiredError,
  subscriptionState,
  webBilling,
  type Subscription,
} from '../subscription';
import { billingMode } from '../billing/mode';
import { periodEnd } from '../routers/subscription';
import { canWithdraw, isUkPurchase, saleCurrency } from '../billing/regions';
import { makeFakeDb } from './_fake-db';

const NOW = new Date('2026-12-30T12:00:00Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

const saved = { ...process.env };
beforeEach(() => {
  for (const key of Object.keys(process.env)) if (key.startsWith('BILLING_')) delete process.env[key];
  process.env.BILLING_MODE = 'test';
  process.env.DATABASE_URL = 'postgresql://u:p@localhost:5433/showbook_e2e';
});
afterEach(() => {
  process.env = { ...saved };
});

function subscription(over: Partial<Subscription> = {}): Subscription {
  return {
    userId: 'u',
    store: 'stripe',
    sandbox: true,
    productId: 'showbook_monthly',
    isTrial: false,
    periodStartedAt: day(-20),
    expiresAt: day(10),
    paymentFailedAt: null,
    willRenew: true,
    remindedFor: null,
    billedIn: null,
    refundedIds: [],
    untoldSince: null,
    tellingUntil: null,
    lastEventAt: null,
    updatedAt: NOW,
    ...over,
  };
}

/** A db that answers one account lookup and fails on any other query. */
function dbWith(subscriptions: Subscription[] | null, createdAt = day(-1)) {
  const account = { email: 'u@test.local', createdAt };
  const rows =
    subscriptions === null
      ? []
      : subscriptions.length === 0
        ? [{ ...account, subscription: null }]
        : subscriptions.map((sub) => ({ ...account, subscription: sub }));
  return makeFakeDb({ authUserId: null, selectResults: [rows] }) as never;
}
const noDb = makeFakeDb({ authUserId: null }) as never;
const stateOf = async (subs: Subscription[], createdAt?: Date) =>
  (await getSubscriptionAccess(dbWith(subs, createdAt), 'u', NOW))?.state;

describe('settings', () => {
  it('takes only test keys, and needs all of them to sell on the website', () => {
    assert.equal(webBilling(), null);
    process.env.STRIPE_SECRET_KEY = 'rk_test_1';
    process.env.REVENUECAT_SECRET_KEY = 'sk_1';
    assert.equal(webBilling(), null);
    process.env.REVENUECAT_STRIPE_PUBLIC_KEY = 'strp_1';
    assert.ok(webBilling());
    process.env.STRIPE_SECRET_KEY = 'rk_live_1';
    assert.equal(billingMode(), 'off');
    assert.equal(webBilling(), null);
  });

  it('is off unless the mode is one we know, and live mode needs more than its name', () => {
    assert.equal(billingMode(), 'test');
    for (const mode of [undefined, '', 'off', 'live', '1']) {
      if (mode === undefined) delete process.env.BILLING_MODE;
      else process.env.BILLING_MODE = mode;
      assert.equal(billingMode(), 'off', String(mode));
    }
  });

  it('is live only on the live database, with a live key and everything a sale needs', () => {
    const LIVE = {
      BILLING_MODE: 'live',
      DATABASE_URL: 'postgresql://u:p@db:5432/showbook_prod',
      STRIPE_SECRET_KEY: 'rk_live_1',
      REVENUECAT_SECRET_KEY: 'sk_1',
      REVENUECAT_STRIPE_PUBLIC_KEY: 'strp_1',
      STRIPE_WEBHOOK_SECRET: 'whsec_1',
      REVENUECAT_WEBHOOK_AUTH: 'a',
      REVENUECAT_WEBHOOK_SIGNING_SECRET: 'b',
    };
    const modeWith = (over: Record<string, string>) => {
      Object.assign(process.env, LIVE, over);
      return billingMode();
    };
    assert.equal(modeWith({}), 'live');
    assert.ok(webBilling());
    for (const name of Object.keys(LIVE)) assert.equal(modeWith({ [name]: '' }), 'off', name);
    assert.equal(modeWith({ STRIPE_SECRET_KEY: 'rk_test_1' }), 'off');
    assert.equal(modeWith({ DATABASE_URL: 'postgresql://u:p@db:5432/showbook' }), 'off');
    // A mistake here would lock people who are meant to have it free.
    assert.equal(modeWith({ BILLING_FREE_EMAILS: 'fan@example.com; other@example.com' }), 'off');
    assert.equal(modeWith({ BILLING_FREE_EMAILS: '', BILLING_FREE_BEFORE: 'soon' }), 'off');
  });

  it('gives money back by itself only where it sells for real', () => {
    const cases = [['DE', 'usd'], ['GB', 'gbp'], [null, 'eur']] as const;
    for (const [country, currency] of cases) {
      assert.equal(canWithdraw(country, currency, { test: true }), true);
      assert.equal(canWithdraw(country, currency, { test: false }), false);
    }
    assert.equal(isUkPurchase('GB', 'gbp', { test: true }), true);
    assert.equal(isUkPurchase('GB', 'gbp', { test: false }), false);
  });

  it('refuses test mode on the live database only', () => {
    const on = (name: string) => {
      process.env.DATABASE_URL = `postgresql://u:p@db:5432/${name}`;
      return billingMode();
    };
    assert.equal(on('showbook_prod'), 'off');
    assert.equal(on('showbook_prod?sslmode=disable'), 'off');
    assert.equal(on('showbook_prod_copy'), 'off');
    assert.equal(on('showbook_product'), 'test');
    assert.equal(on('showbook'), 'test');
  });

  it('sells on the website only in the US, the EU and the UK, and for real only in the US', async () => {
    const sold = async (country: string | null) =>
      (await getSubscriptionStatus(dbWith([]), 'u', country, NOW))?.soldOnWeb;
    for (const country of ['US', 'GB', 'DE', null]) assert.equal(await sold(country), true, `${country}`);
    for (const country of ['NO', 'AU', 'CA', 'XX', 'T1']) assert.equal(await sold(country), false, country);
    // On a server, no country means Cloudflare's header is off.
    const env = process.env as Record<string, string | undefined>;
    const was = env.NODE_ENV;
    env.NODE_ENV = 'production';
    const guarded = await sold(null);
    if (was === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = was;
    assert.equal(guarded, false);
    // The rest have a price, but not for real money yet.
    const real = (country: string) => saleCurrency(country, { test: false });
    assert.deepEqual(['US', 'DE', 'GB'].map(real), ['usd', null, null]);
    process.env.BILLING_MODE = 'off';
    process.env.BILLING_TEST_COUNTRY = 'DE';
    assert.equal(subscriptionOffer('US').currency, 'usd');
  });

  it('sells in euros or own money in the EU, in pounds in the UK and in dollars elsewhere', () => {
    const price = (country: string | null) => {
      const { currency, monthly, yearly } = subscriptionOffer(country);
      return [currency, monthly, yearly];
    };
    // Réunion is in the EU, with its own code.
    for (const country of ['DE', 'RE']) assert.deepEqual(price(country), ['eur', 3.49, 29.99]);
    assert.deepEqual(['CZ', 'DK', 'HU', 'PL', 'RO', 'SE'].map(price), [
      ['czk', 79, 699], ['dkk', 29, 199], ['huf', 1490, 9990],
      ['pln', 14.99, 99.99], ['ron', 14.99, 129.99], ['sek', 39, 299],
    ]);
    assert.deepEqual(price('GB'), ['gbp', 2.99, 24.99]);
    for (const country of ['US', null]) {
      assert.deepEqual(price(country), ['usd', 2.99, 24.99]);
    }
    process.env.BILLING_MONTHLY_EUR = '3.99';
    assert.deepEqual(price('DE'), ['eur', 3.99, 29.99]);
    process.env.BILLING_TEST_COUNTRY = 'GB';
    assert.deepEqual(price('US'), ['gbp', 2.99, 24.99]);
  });

  it('defaults to the agreed offer, ignores nonsense and drops a yearly price of 0', () => {
    assert.deepEqual(subscriptionOffer(), {
      currency: 'usd',
      monthly: 2.99,
      yearly: 24.99,
      trialDays: 14,
    });
    process.env.BILLING_MONTHLY_USD = 'lots';
    process.env.BILLING_YEARLY_USD = '0';
    process.env.BILLING_TRIAL_DAYS = '0';
    assert.deepEqual(subscriptionOffer(), {
      currency: 'usd',
      monthly: 2.99,
      yearly: null,
      trialDays: 0,
    });
  });
});

describe('subscriptionState', () => {
  it('follows the dates', () => {
    assert.equal(subscriptionState(subscription(), NOW), 'active');
    assert.equal(subscriptionState(subscription({ isTrial: true }), NOW), 'trial');
    assert.equal(subscriptionState(subscription({ isTrial: true, willRenew: false }), NOW), 'cancelled');
    assert.equal(
      subscriptionState(subscription({ expiresAt: NOW, willRenew: false }), NOW),
      'ended',
    );
  });

  it('ends with the paid days when a payment fails, and waits for it to be paid', () => {
    const failed = subscription({ expiresAt: day(2), paymentFailedAt: NOW });
    assert.equal(subscriptionState(failed, day(1.9)), 'payment_problem');
    assert.equal(subscriptionState(failed, day(2)), 'unpaid');
    // The store has given up by now, or it was cancelled.
    assert.equal(subscriptionState(failed, day(60)), 'ended');
    assert.equal(subscriptionState({ ...failed, willRenew: false }, day(2)), 'ended');
  });

  it('gives a renewal a day to be reported', () => {
    const due = subscription({ expiresAt: NOW });
    assert.equal(subscriptionState(due, day(0.9)), 'active');
    assert.equal(subscriptionState(due, day(1)), 'ended');
  });

});

describe('periodEnd', () => {
  it('stays inside the next month', () => {
    const end = (period: 'monthly' | 'yearly', from: string) =>
      periodEnd(period, new Date(`${from}T10:00:00Z`)).toISOString().slice(0, 10);
    assert.equal(end('monthly', '2027-01-15'), '2027-02-15');
    assert.equal(end('monthly', '2027-01-31'), '2027-02-28');
    assert.equal(end('monthly', '2026-12-30'), '2027-01-30');
    assert.equal(end('yearly', '2028-02-29'), '2029-02-28');
  });
});

describe('who is locked', () => {
  it('reads nothing while it is off or for the demo', async () => {
    assert.equal(await getSubscriptionAccess(noDb, DEMO_USER_ID, NOW), null);
    delete process.env.BILLING_MODE;
    assert.equal(await getSubscriptionAccess(noDb, 'u', NOW), null);
    assert.equal(await canUseApp(noDb, 'u'), true);
    await assertCanCall(noDb, 'u', 'shows.list');
  });

  it('tells new, paying and lapsed accounts apart', async () => {
    assert.equal(await stateOf([]), 'none');
    assert.equal(await stateOf([subscription()]), 'active');
    assert.equal(await stateOf([subscription({ expiresAt: day(-1) })]), 'ended');
    assert.equal(await getSubscriptionAccess(dbWith(null), 'u', NOW), null);
  });

  it('is open while either store is running, and shows both', async () => {
    const stripe = subscription({ expiresAt: day(3) });
    const apple = subscription({ store: 'app_store', productId: 'showbook_yearly', expiresAt: day(300) });
    const both = await getSubscriptionStatus(dbWith([stripe, apple]), 'u', null, NOW);
    assert.deepEqual([both?.stores, both?.period], [['app_store', 'stripe'], 'yearly']);
    const same = await getSubscriptionStatus(
      dbWith([stripe, { ...apple, productId: stripe.productId }]),
      'u',
      null,
      NOW,
    );
    assert.deepEqual(same?.stores, ['app_store', 'stripe']);
    const one = await getSubscriptionStatus(
      dbWith([stripe, { ...apple, expiresAt: day(-5) }]),
      'u',
      null,
      NOW,
    );
    assert.deepEqual([one?.state, one?.stores], ['active', ['stripe']]);
  });

  it('shows the one that will charge, not the one that ends last', async () => {
    const renewing = subscription({ expiresAt: day(3) });
    const other = { store: 'app_store', expiresAt: day(300) } as const;
    assert.equal(await stateOf([subscription({ ...other, willRenew: false }), renewing]), 'active');
    const failed = subscription({ ...other, expiresAt: day(-1), paymentFailedAt: day(-1) });
    assert.equal(await stateOf([failed, renewing]), 'active');
    // One that is still paid for keeps the app open.
    assert.equal(await stateOf([failed, subscription({ willRenew: false })]), 'cancelled');
  });

  it('locks an unpaid one, and still names the store to pay', async () => {
    const failed = subscription({ expiresAt: day(-1), paymentFailedAt: day(-1) });
    const old = subscription({ store: 'app_store', expiresAt: day(-0.5), willRenew: false });
    assert.equal(await canUseApp(dbWith([failed]), 'u'), false);
    const status = await getSubscriptionStatus(dbWith([old, failed]), 'u', null, NOW);
    assert.deepEqual([status?.state, status?.stores], ['unpaid', ['stripe']]);
    // Also beside one that keeps the app open.
    const running = { ...old, expiresAt: day(5) };
    const both = await getSubscriptionStatus(dbWith([failed, running]), 'u', null, NOW);
    assert.deepEqual([both?.state, both?.stores], ['cancelled', ['app_store', 'stripe']]);
  });

  it("ignores another app's purchase", async () => {
    assert.equal(await stateOf([subscription({ productId: 'other_monthly' })]), 'none');
  });

  it('keeps accounts made before the cutoff free, and only those', async () => {
    process.env.BILLING_FREE_BEFORE = '2026-12-30T00:00:00Z';
    assert.equal(await stateOf([], day(-1)), 'included');
    assert.equal(await stateOf([subscription({ expiresAt: day(-1) })], day(-1)), 'included');
    assert.equal(await stateOf([], day(1)), 'none');
    // A mistake in it turns the subscription off rather than locking everyone.
    process.env.BILLING_FREE_BEFORE = 'soon';
    assert.equal(billingMode(), 'off');
  });

  it('keeps the listed addresses free, however they are written, and nobody else', async () => {
    process.env.BILLING_FREE_EMAILS = 'other@test.local, U@Test.Local ,';
    assert.equal(await stateOf([]), 'included');
    assert.equal(await stateOf([subscription({ expiresAt: day(-1) })]), 'included');
    // One that is running stays in sight, so that it can be cancelled.
    assert.equal(await stateOf([subscription()]), 'active');
    process.env.BILLING_FREE_EMAILS = 'xu@test.local,u@test.local.example';
    assert.equal(await stateOf([]), 'none');
  });

  it('marks the sign-ins of free and test accounts, and gives a test account nothing', async () => {
    const mark = (createdAt?: Date) => signInMark(dbWith([], createdAt), 'u');
    assert.deepEqual(await mark(), {});
    process.env.BILLING_TEST_EMAILS = 'other@test.local, U@Test.Local ,';
    assert.deepEqual(await mark(), { free: true });
    assert.equal(await stateOf([]), 'none');
    // A mistake in it changes nothing else.
    process.env.BILLING_TEST_EMAILS = 'xu@test.local;u@test.local';
    assert.deepEqual(await mark(), {});
    assert.equal(billingMode(), 'test');
    process.env.BILLING_FREE_EMAILS = 'u@test.local';
    assert.deepEqual(await mark(), { free: true });
    process.env.BILLING_FREE_EMAILS = '';
    process.env.BILLING_FREE_BEFORE = '2026-12-30T00:00:00Z';
    assert.deepEqual(await mark(day(-1)), { free: true });
    assert.deepEqual(await mark(day(1)), {});
    // Whether or not anything is sold here.
    delete process.env.BILLING_MODE;
    assert.deepEqual(await mark(day(-1)), { free: true });
  });

  it('leaves the mark out when the account is missing or the lookup fails', async () => {
    process.env.BILLING_TEST_EMAILS = 'u@test.local';
    assert.deepEqual(await signInMark(dbWith(null), 'u'), {});
    assert.deepEqual(await signInMark(noDb, undefined), {});
    const broken = {
      select: () => ({ from: () => ({ where: () => Promise.reject(new Error('down')) }) }),
    } as never;
    assert.deepEqual(await signInMark(broken, 'u'), {});
  });

  it('refuses everything except subscribing and leaving', async () => {
    for (const open of ['subscription.status', 'account.delete', 'shows.deleteAll']) {
      await assertCanCall(noDb, 'u', open);
    }
    await assert.rejects(
      assertCanCall(dbWith([]), 'u', 'shows.list'),
      (err: unknown) => err instanceof SubscriptionRequiredError && err.code === 'FORBIDDEN',
    );
  });

  it('offers the trial once', async () => {
    const fresh = await getSubscriptionStatus(dbWith([]), 'u', null, NOW);
    assert.deepEqual([fresh?.offer.trialDays, fresh?.stores, fresh?.endsAt], [14, [], null]);
    const back = await getSubscriptionStatus(dbWith([subscription({ expiresAt: day(-1) })]), 'u', null, NOW);
    assert.deepEqual([back?.state, back?.offer.trialDays, back?.period], ['ended', 0, null]);
  });
});
