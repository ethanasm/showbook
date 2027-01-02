/**
 * Paying on the website against Postgres, with Stripe and RevenueCat faked at
 * `fetch`. Run like `subscription.integration.test.ts`.
 */

import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq, inArray } from 'drizzle-orm';
import { accounts, db, usedTrials, users, userSubscriptions } from '@showbook/db';
import { accountPlan } from '../account-plan';
import { __resetStripeCacheForTests, type StripeSubscription } from '../billing/stripe';
import { __speedUpTellingForTests, tellRevenueCat } from '../billing/tell';
import { child } from '@showbook/observability';
import { chargeRefunded, checkSubscriptions, closeBilling, completeCheckout, refreshAccount, subscriptionChanged, syncAccount } from '../billing/sync';
import { takesPlace } from '../places';
import { __resetRateLimitsForTests } from '../rate-limit';
import { subscriptionState } from '../subscription';
import { appRouter } from '../root';
import { createContext } from '../trpc';
import { sendRenewalReminders, type RenewalReminder } from '../billing/reminders';
import { runWithdrawal, type WithdrawalEmail } from '../billing/withdraw';
import type { WithdrawalJob } from '../job-queue';
import { installFakeSender, type FakeSenderCalls } from './_fake-sender';
import { callerFor, cleanupByPrefix, createTestUser } from './_test-helpers';

const PREFIX = 'a1b50002';
const DAY_MS = 86_400_000;
const day = (n: number) => new Date(Date.now() + n * DAY_MS);
const user = (name: string) => `${PREFIX}-${name}`;
const saved = { ...process.env };
const realFetch = globalThis.fetch;

interface FakeSub {
  id: string;
  customer: string;
  status: string;
  price: string;
  created?: number;
  trial_end?: number;
  interval?: string;
  currency?: string;
  invoice?: string;
  intent?: string;
  /** What the next invoice is by the time it is cancelled. */
  meanwhile?: Partial<FakeSub>;
  cancel_at_period_end?: boolean;
  metadata?: Record<string, string>;
  periodStart?: number;
  periodEnd?: number;
  ended_at?: number;
  /** Paid back: all of it, or a part. */
  refund?: 'full' | 'part';
  /** What the newest invoice charged. */
  paid?: number;
  /** The buyer's own money, when Stripe converted the price. */
  paidIn?: string;
}
/** The two providers, as far as Showbook sees them. */
let calls: { method: string; path: string; body: URLSearchParams }[];
let subs: FakeSub[];
let sessions: { id: string; customer: string; status: string; subscription: string | null; metadata: Record<string, string> }[];
let purchases: Record<string, Record<string, unknown>>;
let reported: string[];
/** RevenueCat's answers of 429 still to come, and how many posts it had at once. */
let busy: number;
let retryAfter: number;
let hanging: boolean;
let posting: number;
let mostAtOnce: number;
let down: string | null;
let queued: FakeSenderCalls;
let failing: string | null;
let refusesEnded: boolean;
let failingWith: { status: number; code: string };
let missingCustomer: string | null;
let slowMs: number;
let monthlyCents: number;
let euroTax: string;
let country: string;
let managed: boolean;
let customers = 0;

const PRICES: Record<string, string> = { showbook_monthly: 'price_m', showbook_yearly: 'price_y' };

function purchase(over: Record<string, unknown> = {}) {
  return {
    store: 'stripe',
    is_sandbox: true,
    period_type: 'normal',
    purchase_date: day(-1),
    expires_date: day(29),
    billing_issues_detected_at: null,
    unsubscribe_detected_at: null,
    refunded_at: null,
    ...over,
  };
}

const asStripe = (sub: FakeSub) => ({
  created: day(-1).getTime() / 1000,
  currency: 'usd',
  trial_end: null,
  ...sub,
  items: {
    data: [
      {
        price: {
          id: sub.price,
          product: sub.price.replace('price', 'prod'),
          recurring: { interval: sub.interval ?? 'month' },
        },
        current_period_start: sub.periodStart ?? sub.created ?? day(-1).getTime() / 1000,
        current_period_end: sub.periodEnd ?? sub.trial_end ?? day(29).getTime() / 1000,
      },
    ],
  },
  presentment_details: sub.paidIn ? { presentment_currency: sub.paidIn } : null,
  latest_invoice: {
    status: sub.invoice ?? 'paid',
    amount_paid: sub.paid ?? 0,
    currency: sub.currency ?? 'eur',
    payments: { data: [{ status: 'paid', payment: { payment_intent: sub.intent ?? `pi_${sub.id}` } }] },
  },
});

function answer(method: string, url: URL, init: RequestInit): unknown {
  const path = url.pathname.replace('/v1', '');
  const body = new URLSearchParams(url.host === 'api.stripe.com' ? String(init.body ?? '') : '');
  calls.push({ method, path, body });
  const id = decodeURIComponent(path.split('/')[2] ?? '');
  if (url.host === 'api.revenuecat.com') {
    if (path === '/receipts') {
      const { fetch_token } = JSON.parse(String(init.body)) as { fetch_token: string };
      if (busy > 0) {
        busy -= 1;
        return Response.json({ code: 7638 }, { status: 429, headers: { 'retry-after': String(retryAfter) } });
      }
      reported.push(fetch_token);
      // As the real one does (tried 2026-12-30).
      const sub = subs.find((s) => s.id === fetch_token);
      if (sub?.status === 'past_due') return Response.json({ code: 7103 }, { status: 400 });
      if (sub?.status === 'canceled' && refusesEnded) return Response.json({ code: 7103 }, { status: 400 });
      return {};
    }
    if (method === 'DELETE') delete purchases[id];
    return { subscriber: { subscriptions: purchases[id] ?? {} } };
  }
  const customer = url.searchParams.get('customer');
  const charge = (s: FakeSub) => ({ id: `ch_${s.id}`, payment_intent: s.intent ?? `pi_${s.id}`, refunded: s.refund === 'full' });
  if (path === '/charges') return { data: subs.filter((s) => s.customer === customer).map(charge) };
  if (path.startsWith('/charges/')) return charge(subs.find((s) => `ch_${s.id}` === id)!);
  if (path === '/prices') {
    return {
      data: Object.entries(PRICES).map(([lookup_key, price]) => ({
        id: price,
        product: price.replace('price', 'prod'),
        unit_amount: price === 'price_m' ? monthlyCents : 2499,
        tax_behavior: 'exclusive',
        currency_options: {
          eur: { unit_amount: price === 'price_m' ? 349 : 2999, tax_behavior: euroTax },
          sek: { unit_amount: price === 'price_m' ? 3900 : 29900, tax_behavior: 'inclusive' },
        },
        lookup_key,
      })),
    };
  }
  if (path === '/prices/price_y') {
    return { unit_amount: 2499, tax_behavior: 'exclusive', currency_options: { gbp: { unit_amount: 2499, tax_behavior: 'inclusive' }, eur: { unit_amount: 2999, tax_behavior: 'inclusive' } } };
  }
  if (path === '/customers/' + id && method === 'GET') return { address: { country } };
  if (path === '/refunds') return { status: 'succeeded' };
  if (path === '/customers') return { id: `cus_${++customers}` };
  if (path === '/subscriptions') {
    return {
      data: subs
        .filter((s) => s.customer === customer && (url.searchParams.get('status') === 'all' || s.status !== 'canceled'))
        .map(asStripe),
    };
  }
  if (path.startsWith('/subscriptions/')) {
    const sub = subs.find((s) => s.id === id);
    if (method === 'GET') return sub && asStripe(sub);
    if (sub) Object.assign(sub, { status: 'canceled', ended_at: Math.floor(Date.now() / 1000) }, sub.meanwhile);
    return {};
  }
  if (path === '/checkout/sessions' && method === 'GET') {
    return { data: sessions.filter((s) => s.customer === customer && s.status === 'open') };
  }
  if (path === '/checkout/sessions') {
    const session = {
      id: `cs_test_${sessions.length}`,
      customer: body.get('customer')!,
      status: 'open',
      subscription: null,
      metadata: {
        app: body.get('metadata[app]')!,
        app_user_id: body.get('metadata[app_user_id]')!,
        server: body.get('metadata[server]')!,
      },
    };
    sessions.push(session);
    return { ...session, url: `https://pay.test/${session.id}`, managed_payments: { enabled: managed } };
  }
  if (path.startsWith('/checkout/sessions/')) {
    const session = sessions.find((s) => s.id === path.split('/')[3])!;
    if (method === 'POST') session.status = 'expired';
    const sub = subs.find((s) => s.id === session.subscription);
    return { ...session, subscription: sub ? asStripe(sub) : null };
  }
  if (path === '/billing_portal/configurations') return method === 'GET' ? { data: [] } : { id: 'bpc_1' };
  if (path === '/billing_portal/sessions') return { url: 'https://billing.test/1' };
  throw new Error(`Unexpected ${method} ${path}`);
}

/** The events logged while `work` runs, each with its level. */
async function logged(work: () => Promise<unknown>): Promise<string[]> {
  const seen: string[] = [];
  // Every child logger writes through this one.
  const root = Object.getPrototypeOf(child({})) as Record<symbol, unknown>;
  let write: symbol | undefined;
  for (let base: object = root; !write; base = Object.getPrototypeOf(base) as object) {
    write = Object.getOwnPropertySymbols(base).find((symbol) => symbol.description === 'pino.write');
  }
  root[write] = ({ event, country, userId }: Record<string, unknown>, _: string, level: number) => {
    const how = level >= 50 ? 'error' : level >= 40 ? 'warn' : 'info';
    seen.push([how, event, ...(country ? [country, userId ?? 'nobody'] : [])].join(' '));
  };
  try {
    await work();
  } finally {
    delete root[write];
  }
  return seen;
}

const called = (method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path);
const rowsOf = (userId: string) =>
  db.select().from(userSubscriptions).where(eq(userSubscriptions.userId, userId));
const stateOf = async (userId: string) =>
  (await callerFor(userId).subscription.status())?.state;
const customerOf = async (userId: string) =>
  (await db.select({ c: users.stripeCustomerId }).from(users).where(eq(users.id, userId)))[0]?.c ?? null;

/** Goes to Stripe's page and pays. Returns the checkout's id. */
async function pay(userId: string, over: Record<string, unknown> = {}): Promise<string> {
  await callerFor(userId).subscription.checkout({ period: 'monthly' });
  const session = sessions.at(-1)!;
  const { customer, metadata } = session;
  const trial = over.period_type === 'trial';
  const sub: FakeSub = {
    id: `sub_${subs.length}`,
    customer,
    metadata,
    price: 'price_m',
    ...(trial ? { status: 'trialing', trial_end: day(14).getTime() / 1000 } : { status: 'active' }),
  };
  subs.push(sub);
  Object.assign(session, { status: 'complete', subscription: sub.id });
  purchases[userId] = { ...purchases[userId], price_m: purchase(over) };
  return session.id;
}
/** What Stripe's webhook does for the subscription of a checkout. */
const reportedByStripe = (session: string, what: 'started' | 'paid' | 'changed' = 'started') =>
  subscriptionChanged(db, sessions.find((s) => s.id === session)!.subscription!, what, new Date());
const age = (userId: string, updatedAt: Date) =>
  db.update(userSubscriptions).set({ updatedAt }).where(eq(userSubscriptions.userId, userId));

async function cleanup() {
  await cleanupByPrefix(PREFIX);
  await db.delete(usedTrials);
}
before(cleanup);
after(cleanup);
beforeEach(async () => {
  await db.update(users).set({ checkoutStartedAt: null });
  await db.update(userSubscriptions).set({ untoldSince: null });
  Object.assign(process.env, {
    BILLING_MODE: 'test',
    STRIPE_SECRET_KEY: 'rk_test_x',
    REVENUECAT_SECRET_KEY: 'sk_x',
    REVENUECAT_STRIPE_PUBLIC_KEY: 'strp_x',
    NEXTAUTH_URL: 'https://showbook.test/',
    TOKEN_KEY: '11'.repeat(32),
  });
  calls = [];
  subs = [];
  sessions = [];
  purchases = {};
  reported = [];
  busy = 0;
  retryAfter = 0;
  hanging = false;
  posting = 0;
  mostAtOnce = 0;
  __speedUpTellingForTests(10);
  down = null;
  failing = null;
  refusesEnded = false;
  failingWith = { status: 500, code: 'api_error' };
  missingCustomer = null;
  slowMs = 0;
  monthlyCents = 299;
  euroTax = 'inclusive';
  country = 'DE';
  managed = true;
  __resetStripeCacheForTests();
  __resetRateLimitsForTests();
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.host === down) return Response.json({ error: { code: 'down' } }, { status: 500 });
    if (slowMs) await new Promise((r) => setTimeout(r, slowMs));
    if (failing && url.pathname.endsWith(failing) && init.method !== 'GET') {
      return Response.json({ error: { code: failingWith.code } }, { status: failingWith.status });
    }
    const about = `${url.search}&${typeof init.body === 'string' ? init.body : ''}`;
    if (missingCustomer && about.includes(`customer=${missingCustomer}`)) {
      return Response.json(
        { error: { code: 'resource_missing', param: 'customer' } },
        { status: 400 },
      );
    }
    if (hanging && url.pathname.startsWith('/v1/subscribers/')) {
      await new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));
    }
    const isPost = url.pathname.endsWith('/receipts');
    if (isPost) {
      mostAtOnce = Math.max(mostAtOnce, ++posting);
      await new Promise((r) => setTimeout(r, 10));
      posting -= 1;
    }
    const result = answer(init.method ?? 'GET', url, init);
    if (result instanceof Response) return result;
    return Response.json(JSON.parse(JSON.stringify(result)));
  }) as typeof fetch;
});
afterEach(() => {
  process.env = { ...saved };
  globalThis.fetch = realFetch;
});

describe('subscribing on the website', () => {
  it('works the same while Free, Pass and Pro apply', async () => {
    const id = user('plans');
    await createTestUser(id);
    process.env.ACCESS_POLICY = 'enforce';
    const caller = callerFor(id);
    assert.equal(await caller.subscription.status(), null);
    assert.equal((await caller.pass.status())?.subscription.webCheckout, true);
    const { url } = await caller.subscription.checkout({ period: 'yearly' });
    assert.match(url, /^https:\/\/pay\.test\//);
  });

  it('opens the account once Stripe says the checkout is paid', async () => {
    const id = user('buy');
    await createTestUser(id);
    const { url } = await callerFor(id).subscription.checkout({ period: 'monthly' });
    assert.equal(url, 'https://pay.test/cs_test_0');
    const sent = Object.fromEntries(called('POST', '/checkout/sessions')[0]!.body);
    const customer = await customerOf(id);
    assert.deepEqual(sent, {
      mode: 'subscription',
      'managed_payments[enabled]': 'true',
      currency: 'usd',
      'line_items[0][price]': 'price_m',
      'line_items[0][quantity]': '1',
      customer,
      client_reference_id: id,
      payment_method_collection: 'always',
      'metadata[app]': 'showbook',
      'metadata[app_user_id]': id,
      'metadata[server]': 'https://showbook.test',
      'subscription_data[metadata][app]': 'showbook',
      'subscription_data[metadata][app_user_id]': id,
      'subscription_data[metadata][server]': 'https://showbook.test',
      'subscription_data[trial_period_days]': '14',
      'branding_settings[display_name]': 'Showbook',
      'branding_settings[icon][type]': 'url',
      'branding_settings[icon][url]': 'https://showbook.test/apple-icon.png',
      success_url: 'https://showbook.test/subscribe?session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'https://showbook.test/subscribe?checkout=cancelled',
    });
    assert.equal(await completeCheckout(db, 'cs_test_0', id), 'not_paid');
    assert.equal(await stateOf(id), 'none');

    const session = await pay(id, { period_type: 'trial', expires_date: day(14) });
    // The earlier page can't be paid any more, and there is still one customer.
    assert.equal(sessions[0]!.status, 'expired');
    assert.equal(await customerOf(id), customer);
    assert.equal(await accountPlan(id), undefined);
    assert.equal(await completeCheckout(db, session, user('someone-else')), 'not_ours');
    assert.equal(await completeCheckout(db, session, id), 'done');
    // The webhook comes too, and changes nothing.
    assert.equal(await reportedByStripe(session), 'done');
    assert.deepEqual(reported, ['sub_0']);
    const status = await callerFor(id).subscription.status();
    assert.deepEqual(
      [status?.state, status?.stores, status?.period, status?.pretend, status?.webCheckout],
      ['trial', ['stripe'], 'monthly', false, true],
    );
    assert.equal((await rowsOf(id)).length, 1);
    assert.equal(await accountPlan(id), 'trial');

    await assert.rejects(callerFor(id).subscription.checkout({ period: 'yearly' }), /already has/);
    await assert.rejects(callerFor(id).subscription.testEvent({ event: 'end' }), /no test subscription/);
    await assert.rejects(
      callerFor(id).subscription.testSubscribe({ period: 'monthly', store: 'stripe' }),
      /payment page/,
    );
  });

  const MINE = { app: 'showbook', server: 'https://showbook.test' };
  it('ignores checkouts of other apps and other servers', async () => {
    for (const other of [{ app: 'vpt' }, { server: 'https://elsewhere.test' }]) {
      const metadata = { ...MINE, app_user_id: user('gone'), ...other };
      subs = [{ id: 'sub_v', customer: 'cus_v', status: 'active', price: 'price_m', metadata }];
      sessions = [
        { id: 'cs_other', customer: 'cus_v', status: 'complete', subscription: 'sub_v', metadata },
      ];
      assert.equal(await completeCheckout(db, 'cs_other', user('gone')), 'not_ours');
      assert.equal(await reportedByStripe('cs_other'), 'not_ours');
      assert.equal(subs[0]!.status, 'active');
    }
  });

  it('cancels a checkout paid after the account was deleted', async () => {
    const metadata = { ...MINE, app_user_id: user('gone') };
    subs.push({ id: 'sub_g', customer: 'cus_g', status: 'trialing', price: 'price_m', metadata });
    assert.equal(await subscriptionChanged(db, 'sub_g', 'started', new Date()), 'not_ours');
    assert.equal(subs[0]!.status, 'canceled');
    // Stripe then reports that it ended.
    assert.equal(await subscriptionChanged(db, 'sub_g', 'changed', new Date()), 'not_ours');
    assert.equal(called('DELETE', '/subscriptions/sub_g').length, 1);
  });

  it('is told by Stripe of what happens later, but not of a purchase that never began', async () => {
    const id = user('later');
    await createTestUser(id);
    const session = await pay(id);
    const sub: FakeSub = subs.at(-1)!;
    sub.status = 'incomplete';
    assert.equal(await reportedByStripe(session, 'changed'), 'not_paid');
    // The page it returned to says that nothing was bought.
    assert.equal(await completeCheckout(db, session, id), 'not_paid');
    assert.equal(await stateOf(id), 'none');
    sub.status = 'active';
    await reportedByStripe(session);
    assert.equal(await stateOf(id), 'active');
    assert.equal(called('GET', `/customers/${sub.customer}`).length, 1);
    sub.status = 'past_due';
    assert.equal(await reportedByStripe(session, 'changed'), 'done');
    assert.equal(await stateOf(id), 'unpaid');
    sub.status = 'canceled';
    refusesEnded = true;
    assert.equal(await reportedByStripe(session, 'changed'), 'done');
    assert.equal(await stateOf(id), 'ended');
    // Where it was billed is only of interest once.
    assert.equal(called('GET', `/customers/${sub.customer}`).length, 1);
  });

  it('opens on Stripe\'s word, and goes on telling RevenueCat until it lists the purchase', async () => {
    const id = user('pending');
    await createTestUser(id);
    const session = await pay(id);
    const listed = purchases[id]!;
    purchases[id] = {};
    assert.equal(await reportedByStripe(session), 'pending');
    assert.equal(await stateOf(id), 'active');
    assert.ok((await rowsOf(id))[0]!.untoldSince);
    purchases[id] = listed;
    assert.equal(await reportedByStripe(session), 'done');
    assert.equal((await rowsOf(id))[0]!.untoldSince, null);
  });

  it('never charges a price the page did not show', async () => {
    const id = user('price');
    await createTestUser(id);
    monthlyCents = 499;
    await assert.rejects(callerFor(id).subscription.checkout({ period: 'monthly' }), /payment page/);
    assert.equal(sessions.length, 0);
  });

  it('finds a purchase it had not heard of instead of selling another', async () => {
    const id = user('unheard');
    await createTestUser(id);
    const session = await pay(id);
    assert.ok(session);
    await assert.rejects(callerFor(id).subscription.checkout({ period: 'monthly' }), /already has/);
    assert.equal(await stateOf(id), 'active');
    // Stripe has one, but not for a price of ours.
    const odd = user('odd');
    await createTestUser(odd);
    await pay(odd);
    subs.at(-1)!.price = 'price_other';
    assert.equal(await reportedByStripe(sessions.at(-1)!.id), 'pending');
    await assert.rejects(callerFor(odd).subscription.checkout({ period: 'monthly' }), /Wait a few minutes/);
  });

  it('gives two tabs one page to pay on', async () => {
    const id = user('tabs');
    await createTestUser(id);
    slowMs = 20;
    const { checkout } = callerFor(id).subscription;
    const both = await Promise.allSettled([
      checkout({ period: 'monthly' }),
      checkout({ period: 'yearly' }),
    ]);
    assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.deepEqual(sessions.map((s) => s.status), ['open']);
    // Changing the plan afterwards is fine, and the first page stops working.
    await checkout({ period: 'yearly' });
    assert.deepEqual(sessions.map((s) => s.status), ['expired', 'open']);
    assert.equal(called('POST', '/customers').length, 1);
  });

  it('can be tried again after Stripe fails, with the same customer', async () => {
    const id = user('retry');
    await createTestUser(id);
    const { checkout } = callerFor(id).subscription;
    failing = '/checkout/sessions';
    await assert.rejects(checkout({ period: 'monthly' }));
    await assert.rejects(checkout({ period: 'monthly' }));
    failing = null;
    await checkout({ period: 'monthly' });
    assert.equal(called('POST', '/customers').length, 1);
  });

  it('starts over when the customer was deleted in Stripe', async () => {
    const id = user('nocustomer');
    await createTestUser(id);
    await callerFor(id).subscription.checkout({ period: 'monthly' });
    missingCustomer = await customerOf(id);
    await callerFor(id).subscription.checkout({ period: 'monthly' });
    assert.notEqual(await customerOf(id), missingCustomer);
    assert.equal(sessions.at(-1)!.customer, await customerOf(id));
    await closeBilling(id, missingCustomer);
  });

  it('gives one trial per person, whatever they delete', async () => {
    await db.delete(usedTrials);
    const id = user('trial');
    await createTestUser(id);
    await db.update(users).set({ email: 'Trial@Fan.test' }).where(eq(users.id, id));
    await db.insert(accounts).values({
      userId: id, type: 'oauth', provider: 'google', providerAccountId: `${PREFIX}-sub`,
    });
    await completeCheckout(db, await pay(id, { period_type: 'trial', expires_date: day(14) }), id);
    assert.equal((await db.select().from(usedTrials)).length, 2);
    await callerFor(id).account.delete({ confirmation: 'DELETE' });

    const sameEmail = user('trial2');
    await createTestUser(sameEmail);
    await db.update(users).set({ email: 'trial@fan.test' }).where(eq(users.id, sameEmail));
    const status = await callerFor(sameEmail).subscription.status();
    assert.equal(status?.offer.trialDays, 0);
    await callerFor(sameEmail).subscription.checkout({ period: 'yearly' });
    const { body } = called('POST', '/checkout/sessions').at(-1)!;
    assert.equal(body.has('subscription_data[trial_period_days]'), false);
    assert.equal(body.get('line_items[0][price]'), 'price_y');
  });
});

describe('managing it', () => {
  it("opens Stripe's page, and reads a cancellation on the way back", async () => {
    const id = user('manage');
    await createTestUser(id);
    await assert.rejects(callerFor(id).subscription.manage(), /on the website/);
    await completeCheckout(db, await pay(id), id);
    assert.deepEqual(await callerFor(id).subscription.manage(), { url: 'https://billing.test/1' });
    await callerFor(id).subscription.manage();
    // The page's settings are made once.
    assert.equal(called('POST', '/billing_portal/configurations').length, 1);
    subs.at(-1)!.cancel_at_period_end = true;
    await refreshAccount(db, id);
    assert.equal(await stateOf(id), 'cancelled');
  });

  it('is hidden while the keys are missing', async () => {
    const id = user('nokeys');
    await createTestUser(id);
    delete process.env.REVENUECAT_SECRET_KEY;
    assert.equal((await callerFor(id).subscription.status())?.webCheckout, false);
    await assert.rejects(callerFor(id).subscription.checkout({ period: 'monthly' }), /can't pay/);
    await callerFor(id).subscription.testSubscribe({ period: 'monthly', store: 'stripe' });
    assert.deepEqual(await checkSubscriptions(db), { checked: 0, failed: 0 });
    assert.equal(calls.length, 0);
  });
});

describe('buying on the iPhone', () => {
  const KEY = 'appl_x';
  beforeEach(() => {
    process.env.REVENUECAT_IOS_PUBLIC_KEY = KEY;
  });

  it('opens the account as soon as RevenueCat lists the purchase', async () => {
    const id = user('apple');
    await createTestUser(id);
    const { subscription } = callerFor(id);
    assert.equal((await subscription.status())?.appStoreKey, KEY);
    assert.deepEqual(await subscription.refresh(), { open: false });
    await assert.rejects(
      subscription.testSubscribe({ period: 'monthly', store: 'app_store' }),
      /payment page/,
    );
    purchases[id] = {
      showbook_yearly: purchase({ store: 'app_store', period_type: 'trial', expires_date: day(14) }),
    };
    assert.deepEqual(await subscription.refresh(), { open: true });
    const status = await subscription.status();
    assert.deepEqual(
      [status?.state, status?.stores, status?.period, status?.pretend],
      ['trial', ['app_store'], 'yearly', false],
    );
    await assert.rejects(subscription.testEvent({ event: 'end' }), /no test subscription/);
    // Not a second one on the website, nor a second trial.
    await assert.rejects(subscription.checkout({ period: 'monthly' }), /already has/);
  });

  it("closes a payment page left open in a browser before Apple's sheet opens", async () => {
    const id = user('applepage');
    await createTestUser(id);
    const { subscription } = callerFor(id);
    await subscription.checkout({ period: 'monthly' });
    const page = sessions.at(-1)!;
    await subscription.refresh();
    assert.equal(page.status, 'open');
    assert.deepEqual(await subscription.refresh({ buying: true }), { open: false });
    assert.equal(page.status, 'expired');
  });

  it('lets nobody pay Apple while Stripe can still charge', async () => {
    const id = user('twostores');
    await createTestUser(id);
    const { subscription } = callerFor(id);
    await completeCheckout(db, await pay(id), id);
    const sub: FakeSub = subs.at(-1)!;
    sub.status = 'past_due';
    await assert.rejects(subscription.refresh({ buying: true }), /payment method/);
    assert.equal(sub.status, 'past_due');
    // Cancelled at the end of a period that Stripe is still trying to charge for.
    sub.cancel_at_period_end = true;
    failing = `/subscriptions/${sub.id}`;
    await assert.rejects(subscription.refresh({ buying: true }));
    failing = null;
    assert.deepEqual(await subscription.refresh({ buying: true }), { open: false });
    assert.equal(sub.status, 'canceled');
  });

  it("closes when Apple's renewal or first charge fails, whatever extra days Apple names", async () => {
    for (const period_type of ['normal', 'trial']) {
      const id = user(`apple${period_type}`);
      await createTestUser(id);
      const failed = {
        store: 'app_store',
        period_type,
        billing_issues_detected_at: day(-1),
        expires_date: day(-1),
        grace_period_expires_date: day(15),
      };
      purchases[id] = { showbook_monthly: purchase(failed) };
      await syncAccount(db, id);
      assert.equal(await stateOf(id), 'unpaid');
      assert.deepEqual((await callerFor(id).subscription.status())?.stores, ['app_store']);
      // Apple may still charge for it, so nobody buys a second one.
      await assert.rejects(callerFor(id).subscription.checkout({ period: 'monthly' }), /payment method/);
      purchases[id] = { showbook_monthly: purchase({ ...failed, unsubscribe_detected_at: day(-0.5) }) };
      await syncAccount(db, id);
      assert.equal(await stateOf(id), 'ended');
      purchases[id] = { showbook_monthly: purchase({ store: 'app_store' }) };
      await syncAccount(db, id);
      assert.equal(await stateOf(id), 'active');
    }
  });

  it('is pretend without a public iPhone key, and off without the billing mode', async () => {
    const id = user('applekey');
    await createTestUser(id);
    const { subscription } = callerFor(id);
    // A secret key put there by mistake must never reach a phone.
    for (const key of ['', 'sk_secret']) {
      process.env.REVENUECAT_IOS_PUBLIC_KEY = key;
      assert.equal((await subscription.status())?.appStoreKey, null);
    }
    await subscription.testSubscribe({ period: 'monthly', store: 'app_store' });
    assert.equal((await subscription.status())?.pretend, true);
    process.env.BILLING_MODE = 'off';
    process.env.REVENUECAT_IOS_PUBLIC_KEY = KEY;
    assert.equal(await subscription.status(), null);
    await assert.rejects(subscription.refresh(), /nothing to subscribe/);
  });
});

describe('for real', () => {
  const KEY = 'appl_x';
  const apple = (over: Record<string, unknown> = {}) => purchase({ store: 'app_store', ...over });
  beforeEach(() => {
    Object.assign(process.env, {
      BILLING_MODE: 'live',
      // Only its name counts: the connection is already open.
      DATABASE_URL: 'postgresql://u:p@db:5432/showbook_prod',
      STRIPE_SECRET_KEY: 'rk_live_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      REVENUECAT_WEBHOOK_AUTH: 'a',
      REVENUECAT_WEBHOOK_SIGNING_SECRET: 'b',
      REVENUECAT_IOS_PUBLIC_KEY: KEY,
      BILLING_TEST_COUNTRY: 'DE',
    });
    country = 'US';
  });
  const callerIn = (id: string, from: string) =>
    appRouter.createCaller(createContext({ session: { user: { id } }, country: from }));

  it('sells on the website in the US only, and saves it as a real purchase', async () => {
    const id = user('live');
    await createTestUser(id);
    await assert.rejects(callerIn(id, 'DE').subscription.checkout({ period: 'monthly' }), /doesn't sell in this country/);
    managed = false;
    await assert.rejects(callerFor(id).subscription.checkout({ period: 'monthly' }), /Managed Payments/);
    managed = true;
    const session = await pay(id, { is_sandbox: false, period_type: 'trial', expires_date: day(14) });
    assert.equal(await completeCheckout(db, session, id), 'done');
    assert.equal(await reportedByStripe(session), 'done');
    const [row] = await rowsOf(id);
    assert.deepEqual([row!.sandbox, row!.untoldSince, row!.billedIn], [false, null, 'US']);
    const status = await callerFor(id).subscription.status();
    assert.deepEqual([status?.state, status?.sandbox, status?.testMode], ['trial', false, false]);
    assert.equal(await accountPlan(id), 'trial');
    // A full refund, made by someone in Stripe, ends it like in test mode.
    subs[0]!.refund = 'full';
    assert.equal(await chargeRefunded(db, (await customerOf(id))!, 'ch_sub_0'), 'done');
    assert.equal(await stateOf(id), 'ended');
    assert.equal(called('POST', '/refunds').length, 0);
  });

  it('never gives money back by itself, whatever country the card is from', async () => {
    const id = user('live-foreign');
    await createTestUser(id);
    country = 'DE';
    const session = await pay(id, { is_sandbox: false });
    assert.ok((await logged(() => reportedByStripe(session))).includes('error billing.sold_elsewhere DE nobody'));
    assert.equal(await stateOf(id), 'active');
    assert.equal(await callerFor(id).subscription.withdrawal(), null);
    await assert.rejects(callerFor(id).subscription.withdraw(), /nothing to withdraw/);
    assert.equal(called('POST', '/refunds').length, 0);
  });

  it('has no test buttons, which would open an account for nothing', async () => {
    const id = user('live-buttons');
    await createTestUser(id);
    delete process.env.REVENUECAT_IOS_PUBLIC_KEY;
    for (const store of ['stripe', 'app_store'] as const) {
      await assert.rejects(callerFor(id).subscription.testSubscribe({ period: 'monthly', store }), /nothing to test/);
    }
    await assert.rejects(callerFor(id).subscription.testEvent({ event: 'resume' }), /nothing to test/);
    assert.equal(await stateOf(id), 'none');
  });

  it('never sells to an address on the free list', async () => {
    const id = user('live-free');
    await createTestUser(id);
    const [account] = await db.select({ email: users.email }).from(users).where(eq(users.id, id));
    process.env.BILLING_FREE_EMAILS = `someone@example.com, ${account!.email!.toUpperCase()}`;
    assert.equal(await stateOf(id), 'included');
    assert.equal(await accountPlan(id), 'free');
    await assert.rejects(callerFor(id).subscription.checkout({ period: 'monthly' }), /already has/);
    assert.equal(called('POST', '/checkout/sessions').length, 0);
  });

  it("opens for App Review's test purchase, which uses up no trial and counts as nobody paying", async () => {
    const id = user('review');
    await createTestUser(id);
    await db.delete(usedTrials);
    purchases[id] = { showbook_monthly: apple({ period_type: 'trial', expires_date: day(1) }) };
    assert.deepEqual(await callerFor(id).subscription.refresh(), { open: true });
    const status = await callerFor(id).subscription.status();
    assert.deepEqual(
      [status?.state, status?.sandbox, status?.pretend, status?.offer.trialDays],
      ['trial', true, false, 14],
    );
    assert.equal(await accountPlan(id), 'free');
    assert.equal((await db.select().from(usedTrials)).length, 0);
    // Not when the iPhone app isn't selling here.
    delete process.env.REVENUECAT_IOS_PUBLIC_KEY;
    assert.equal(await stateOf(id), 'none');
  });

  it('never lets a test purchase end, replace or outrank a real one', async () => {
    const id = user('both-kinds');
    await createTestUser(id);
    purchases[id] = { showbook_monthly: apple({ is_sandbox: false, expires_date: day(20), unsubscribe_detected_at: day(-1) }) };
    await syncAccount(db, id);
    assert.equal(await stateOf(id), 'cancelled');
    // RevenueCat lists one of each product, so this hides the real one.
    purchases[id] = { showbook_monthly: apple({ expires_date: day(29) }) };
    await syncAccount(db, id);
    assert.equal((await rowsOf(id)).length, 2);
    const status = await callerFor(id).subscription.status();
    assert.deepEqual([status?.state, status?.sandbox, status?.stores], ['cancelled', false, ['app_store']]);
    // Nor does moving one of them end the other, which may well have stayed.
    await syncAccount(db, id, { movedAway: true });
    assert.equal(await stateOf(id), 'cancelled');
    // The test one ending changes nothing either.
    purchases[id] = { showbook_monthly: apple({ expires_date: day(-2), unsubscribe_detected_at: day(-3) }) };
    await syncAccount(db, id);
    assert.equal(await stateOf(id), 'cancelled');
  });

  it('keeps ten accounts open through test purchases, the latest ones', async () => {
    // Later than any other test's, whose rows are in the same table.
    const ids = Array.from({ length: 11 }, (_, i) => user(`tester-${i}`));
    for (const [i, id] of ids.entries()) {
      await createTestUser(id);
      await db.insert(userSubscriptions).values({
        userId: id,
        store: 'app_store',
        sandbox: true,
        productId: 'showbook_monthly',
        periodStartedAt: day(1 + i / 100),
        expiresAt: day(2),
      });
    }
    assert.deepEqual(await Promise.all(ids.map(stateOf)), ['none', ...Array<string>(10).fill('active')]);
    // Someone who also pays for real takes no place among them.
    purchases[ids[10]!] = { showbook_monthly: apple({ is_sandbox: false }) };
    await syncAccount(db, ids[10]!);
    assert.deepEqual(await Promise.all(ids.map(stateOf)), Array<string>(11).fill('active'));
    // Nor does one that ended.
    const tenth = and(eq(userSubscriptions.userId, ids[10]!), eq(userSubscriptions.sandbox, true));
    await db.update(userSubscriptions).set({ expiresAt: day(-0.5), willRenew: false }).where(tenth);
    await db.delete(userSubscriptions).where(and(eq(userSubscriptions.userId, ids[10]!), eq(userSubscriptions.sandbox, false)));
    assert.deepEqual(await Promise.all([ids[0]!, ids[10]!].map(stateOf)), ['active', 'none']);
  });

  it("ignores what was bought in Stripe's sandbox", async () => {
    const id = user('stripe-test');
    await createTestUser(id);
    await db.insert(userSubscriptions).values({
      userId: id, store: 'stripe', sandbox: true, productId: 'showbook_monthly', periodStartedAt: day(-1), expiresAt: day(20),
    });
    assert.equal(await stateOf(id), 'none');
  });

  it('counts only accounts with a subscription as places taken', async () => {
    const [looked, paying] = [user('looked'), user('paying')];
    for (const id of [looked, paying]) await createTestUser(id);
    purchases[paying] = { showbook_monthly: apple({ is_sandbox: false }) };
    await syncAccount(db, paying);
    const takers = async () =>
      (await db.select({ id: users.id }).from(users).where(and(inArray(users.id, [looked, paying]), takesPlace())))
        .map(({ id }) => id).sort();
    assert.deepEqual(await takers(), [paying]);
    process.env.BILLING_MODE = 'off';
    assert.deepEqual(await takers(), [looked, paying]);
  });
});

describe('what the stores report later', () => {
  it('keeps the same plan from both stores apart, and one that is left out', async () => {
    const id = user('both');
    await createTestUser(id);
    await reportedByStripe(await pay(id));
    purchases[id] = { ...purchases[id], showbook_monthly: purchase({ store: 'app_store' }) };
    assert.equal((await syncAccount(db, id))?.length, 2);
    assert.deepEqual((await callerFor(id).subscription.status())?.stores.sort(), ['app_store', 'stripe']);

    subs.at(-1)!.status = 'canceled';
    purchases[id] = {};
    await syncAccount(db, id);
    assert.deepEqual((await callerFor(id).subscription.status())?.stores, ['app_store']);
    // Unless the purchase moved to another account.
    await syncAccount(db, id, { movedAway: true });
    assert.equal(await stateOf(id), 'ended');
  });

  it("ignores real purchases in test mode, other products and unknown accounts", async () => {
    const id = user('ignore');
    await createTestUser(id);
    purchases[id] = {
      showbook_monthly: purchase({ store: 'app_store', is_sandbox: false }),
      // Only Stripe says what was bought on the website.
      price_m: purchase(),
      vpt_monthly: purchase({ store: 'app_store' }),
      price_other: purchase(),
      showbook_yearly: purchase({ store: 'play_store' }),
      forever: { expires_date: null },
    };
    await syncAccount(db, id);
    assert.deepEqual(await rowsOf(id), []);
    assert.equal(await syncAccount(db, '$RCAnonymousID:1'), null);
  });

  it('learns from Stripe of a failed payment that RevenueCat never mentions', async () => {
    const id = user('silent');
    await createTestUser(id);
    // The first charge after the trial, a moment ago.
    const session = await pay(id, { period_type: 'trial', expires_date: day(14) });
    await completeCheckout(db, session, id);
    const sub: FakeSub = subs.at(-1)!;
    const seconds = (at: Date) => Math.floor(at.getTime() / 1000);
    Object.assign(sub, { status: 'past_due', trial_end: seconds(day(-0.01)), periodStart: seconds(day(-0.01)) });
    await refreshAccount(db, id);
    assert.equal(await stateOf(id), 'unpaid');
    // Its way back is the card, on a page that is still open to it.
    await assert.rejects(callerFor(id).subscription.checkout({ period: 'monthly' }), /payment method/);
    await callerFor(id).subscription.manage();
    const { body } = called('POST', '/billing_portal/sessions').at(-1)!;
    assert.equal(body.get('return_url'), 'https://showbook.test/subscribe?updated=1');
    // The page it paid on still opens, and doesn't wait for anything.
    assert.equal(await completeCheckout(db, session, id), 'done');
    assert.equal(await stateOf(id), 'unpaid');

    // Paid with another card, then a renewal fails: over on the day it was due.
    Object.assign(sub, { status: 'active', periodEnd: seconds(day(29)) });
    await refreshAccount(db, id);
    assert.equal(await stateOf(id), 'active');
    assert.equal(await accountPlan(id), 'paid');
    assert.equal((await rowsOf(id))[0]!.isTrial, false);
    const due = seconds(day(-2));
    Object.assign(sub, { status: 'past_due', periodStart: due });
    await refreshAccount(db, id);
    assert.equal(await stateOf(id), 'unpaid');
    assert.equal((await rowsOf(id))[0]!.expiresAt.getTime(), due * 1000);
    // Cancelled instead of paid: a new one can be bought, and Stripe stops trying.
    sub.cancel_at_period_end = true;
    await refreshAccount(db, id);
    assert.equal(await stateOf(id), 'ended');
    await callerFor(id).subscription.checkout({ period: 'monthly' });
    assert.equal(sub.status, 'canceled');
  });

  it('has RevenueCat list a renewal only once it is paid', async () => {
    const id = user('renewal');
    await createTestUser(id);
    const session = await pay(id);
    await reportedByStripe(session);
    // The new period has begun, and Stripe takes the money an hour later.
    purchases[id] = { price_m: purchase({ expires_date: day(-0.01) }) };
    assert.equal(await reportedByStripe(session, 'changed'), 'done');
    assert.equal(await reportedByStripe(session, 'paid'), 'pending');
    assert.equal(await stateOf(id), 'active');
    purchases[id] = { price_m: purchase({ expires_date: day(30) }) };
    assert.equal(await reportedByStripe(session, 'paid'), 'done');
  });

  const refunded = (sub: FakeSub) => chargeRefunded(db, sub.customer, `ch_${sub.id}`);

  it('ends on a full refund while RevenueCat answers 429, and nothing opens it again', async () => {
    const id = user('refund');
    await createTestUser(id);
    const session = await pay(id);
    await reportedByStripe(session);
    const sub = subs.at(-1)!;
    sub.refund = 'full';
    busy = Infinity;
    assert.equal(await refunded(sub), 'pending');
    assert.equal(await stateOf(id), 'ended');
    assert.equal(sub.status, 'canceled');
    assert.ok((await rowsOf(id))[0]!.untoldSince);

    // RevenueCat goes on listing it, and Stripe calls it active again.
    sub.status = 'active';
    await syncAccount(db, id);
    assert.equal(await stateOf(id), 'ended');
    assert.equal(sub.status, 'canceled');
    sub.status = 'active';
    busy = 0;
    assert.equal(await reportedByStripe(session, 'paid'), 'done');
    assert.equal(await stateOf(id), 'ended');
    const [row] = await rowsOf(id);
    assert.deepEqual([row!.refundedIds, row!.untoldSince], [[sub.id], null]);

    // A new one does. The old refund arriving again leaves it alone.
    await reportedByStripe(await pay(id));
    assert.equal(await stateOf(id), 'active');
    assert.equal(await refunded(sub), 'done');
    assert.equal(await stateOf(id), 'active');
    assert.equal(subs.at(-1)!.status, 'active');
  });

  it('stays closed after a refund when Stripe fails to cancel, and cancels on the next try', async () => {
    const id = user('refund-cancel');
    await createTestUser(id);
    // Its start was never reported either.
    await pay(id);
    const sub = subs.at(-1)!;
    sub.refund = 'full';
    failing = `/subscriptions/${sub.id}`;
    await assert.rejects(refunded(sub), /stripe answered 500/);
    assert.equal(await stateOf(id), 'ended');
    failing = null;
    assert.equal(await refunded(sub), 'done');
    assert.equal(sub.status, 'canceled');
    assert.equal(reported.at(-1), sub.id);
  });

  it('changes nothing on part of a payment, an earlier one or another customer', async () => {
    const id = user('refund-part');
    await createTestUser(id);
    await reportedByStripe(await pay(id));
    const sub = subs.at(-1)!;
    sub.refund = 'part';
    assert.equal(await refunded(sub), 'done');
    // The newest invoice was paid with something else.
    const renewed = { ...sub, id: 'sub_old', customer: 'none', intent: 'pi_before', refund: 'full' as const };
    subs.push(renewed);
    assert.equal(await chargeRefunded(db, sub.customer, 'ch_sub_old'), 'done');
    assert.equal(await stateOf(id), 'active');
    assert.equal(sub.status, 'active');
    const before = calls.length;
    assert.equal(await chargeRefunded(db, 'cus_other', 'ch_x'), 'not_ours');
    assert.equal(calls.length, before);
  });

  it('finds a refund whose event was lost, once RevenueCat mentions one', async () => {
    const id = user('refund-lost');
    await createTestUser(id);
    await reportedByStripe(await pay(id));
    purchases[id] = { price_m: purchase({ refunded_at: day(-0.01) }) };
    // Its word alone ends nothing.
    await syncAccount(db, id);
    assert.equal(await stateOf(id), 'active');
    subs.at(-1)!.refund = 'full';
    await syncAccount(db, id);
    assert.equal(await stateOf(id), 'ended');
    assert.equal(subs.at(-1)!.status, 'canceled');
  });

  it('tells RevenueCat one thing at a time, and waits when it is busy', async () => {
    const id = user('busy');
    await createTestUser(id);
    const session = await pay(id);
    busy = 2;
    const both = await Promise.all([reportedByStripe(session), reportedByStripe(session, 'paid')]);
    assert.deepEqual(both, ['done', 'done']);
    assert.equal(mostAtOnce, 1);
    assert.equal(reported.length, 2);
    // A server that stopped half-way holds its turn for seconds, not for good.
    const hold = (tellingUntil: Date) =>
      db.update(userSubscriptions).set({ tellingUntil }).where(eq(userSubscriptions.userId, id));
    await hold(day(-0.001));
    assert.equal(await reportedByStripe(session, 'changed'), 'done');

    // Told by the check when Stripe's tries didn't get through.
    busy = 3;
    assert.equal(await reportedByStripe(session, 'changed'), 'pending');
    assert.deepEqual(await checkSubscriptions(db), { checked: 0, failed: 0 });
    const later = new Date(Date.now() + 15 * 60_000);
    assert.deepEqual(await checkSubscriptions(db, later), { checked: 1, failed: 0 });
    assert.equal((await rowsOf(id))[0]!.untoldSince, null);
    assert.deepEqual(await checkSubscriptions(db, later), { checked: 0, failed: 0 });
  });

  it('waits as long as RevenueCat asks, for 10 seconds in all', async () => {
    const id = user('patience');
    await createTestUser(id);
    const session = await pay(id);
    // Ten times faster here.
    const timed = async () => {
      const from = Date.now();
      return [await reportedByStripe(session), Date.now() - from] as const;
    };
    busy = 1;
    retryAfter = 4;
    const [told, short] = await timed();
    assert.equal(told, 'done');
    assert.ok(short >= 400 && short < 1_000, `${short}`);
    busy = 1;
    retryAfter = 11;
    const [refused, long] = await timed();
    assert.equal(refused, 'pending');
    assert.ok(long < 400, `${long}`);
    busy = 0;
    // Nor longer for its list, or for a turn someone else has.
    hanging = true;
    const [unlisted, asked] = await timed();
    assert.equal(unlisted, 'pending');
    assert.ok(asked < 3_000, `${asked}`);
    hanging = false;
    await db.update(userSubscriptions).set({ tellingUntil: day(1), untoldSince: null }).where(eq(userSubscriptions.userId, id));
    const [turned, waited] = await timed();
    assert.equal(turned, 'pending');
    assert.ok(waited >= 700 && waited < 3_000, `${waited}`);
    assert.ok((await rowsOf(id))[0]!.untoldSince);
  });

  it('says it as an error once it has gone on for long', async () => {
    const id = user('stuck');
    await createTestUser(id);
    const session = await pay(id);
    const listed = purchases[id]!;
    await reportedByStripe(session);
    failing = '/receipts';
    failingWith = { status: 401, code: '7225' };
    assert.deepEqual(await logged(() => reportedByStripe(session, 'changed')), ['warn billing.report.refused']);
    // Another event doesn't start the clock again.
    const began = day(-2);
    await db.update(userSubscriptions).set({ untoldSince: began }).where(eq(userSubscriptions.userId, id));
    assert.deepEqual(await logged(() => reportedByStripe(session, 'changed')), ['error billing.report.refused']);
    assert.equal((await rowsOf(id))[0]!.untoldSince!.getTime(), began.getTime());
    failing = null;
    purchases[id] = {};
    assert.deepEqual(await logged(() => reportedByStripe(session, 'paid')), ['error billing.checkout.not_listed']);
    // Nor does the check take it for told.
    assert.deepEqual(await checkSubscriptions(db), { checked: 0, failed: 1 });
    assert.ok((await rowsOf(id))[0]!.untoldSince);
    // Stripe trying an event again that is that old counts as well.
    await db.update(userSubscriptions).set({ untoldSince: null }).where(eq(userSubscriptions.userId, id));
    const again = () => subscriptionChanged(db, subs.at(-1)!.id, 'paid', began);
    assert.deepEqual(await logged(again), ['error billing.checkout.not_listed']);
    purchases[id] = listed;
    assert.equal(await reportedByStripe(session, 'paid'), 'done');
    assert.equal((await rowsOf(id))[0]!.untoldSince, null);
  });

  it('posts nothing more once the account is deleted', async () => {
    const id = user('deleted-meanwhile');
    await createTestUser(id);
    const session = await pay(id);
    busy = 1;
    retryAfter = 5;
    const telling = reportedByStripe(session);
    while (busy > 0) await new Promise((r) => setTimeout(r, 10));
    await db.delete(users).where(eq(users.id, id));
    assert.equal(await telling, 'pending');
    assert.deepEqual(reported, []);
  });

  it('remembers what was refused, though another turn got through', async () => {
    const id = user('two-turns');
    await createTestUser(id);
    const session = await pay(id);
    await reportedByStripe(session);
    // The other turn cleared the mark, and this one's purchase isn't listed.
    purchases[id] = {};
    assert.equal((await rowsOf(id))[0]!.untoldSince, null);
    const sub = asStripe(subs.at(-1)!) as StripeSubscription;
    assert.equal(await tellRevenueCat(db, id, [sub], { mustList: sub }), false);
    assert.ok((await rowsOf(id))[0]!.untoldSince);
  });

  it('does not take a refused key for an answer about an ended purchase', async () => {
    const id = user('badkey');
    await createTestUser(id);
    const session = await pay(id);
    await reportedByStripe(session);
    subs.at(-1)!.status = 'canceled';
    subs.at(-1)!.ended_at = Date.now() / 1000;
    failing = '/receipts';
    failingWith = { status: 401, code: '7225' };
    assert.equal(await reportedByStripe(session, 'changed'), 'pending');
    assert.equal(await stateOf(id), 'ended');
    assert.ok((await rowsOf(id))[0]!.untoldSince);
  });

  it('keeps what runs now when the customer from before is heard of again', async () => {
    const id = user('two-customers');
    await createTestUser(id);
    const first = await pay(id);
    await reportedByStripe(first);
    Object.assign(subs.at(-1)!, { status: 'canceled', ended_at: Date.now() / 1000 });
    await reportedByStripe(first, 'changed');
    await db.update(users).set({ stripeCustomerId: null }).where(eq(users.id, id));
    const second = await pay(id);
    await reportedByStripe(second);
    assert.notEqual(subs.at(-1)!.customer, subs.at(-2)!.customer);
    assert.equal(await reportedByStripe(first, 'changed'), 'done');
    assert.equal(await stateOf(id), 'active');
    assert.equal(await completeCheckout(db, first, id), 'done');
    assert.equal(await stateOf(id), 'active');
  });

  it('keeps a new purchase when an older one is still listed or ends late', async () => {
    const id = user('again');
    await createTestUser(id);
    const first = await pay(id);
    await reportedByStripe(first);
    subs.at(-1)!.status = 'canceled';
    await reportedByStripe(first, 'changed');
    assert.equal(await stateOf(id), 'ended');
    const second = await pay(id);
    await reportedByStripe(second);
    await reportedByStripe(first, 'changed');
    assert.equal(await stateOf(id), 'active');
    assert.equal(subs.at(-1)!.status, 'active');
  });

  it('can be bought again once Stripe gives up', async () => {
    const id = user('gaveup');
    await createTestUser(id);
    await completeCheckout(db, await pay(id), id);
    subs.at(-1)!.status = 'past_due';
    await syncAccount(db, id);
    assert.equal(await stateOf(id), 'unpaid');
    subs.at(-1)!.status = 'canceled';
    await syncAccount(db, id);
    assert.equal(await stateOf(id), 'ended');
    await callerFor(id).subscription.checkout({ period: 'monthly' });
  });

  it('does not let an older answer replace a newer one', async () => {
    const id = user('order');
    await createTestUser(id);
    purchases[id] = { showbook_monthly: purchase({ store: 'app_store' }) };
    await syncAccount(db, id, { eventAt: day(-1) });
    await age(id, day(1));
    purchases[id] = { showbook_monthly: purchase({ store: 'app_store', unsubscribe_detected_at: day(0) }) };
    await syncAccount(db, id, { eventAt: day(-3) });
    const [row] = await rowsOf(id);
    assert.equal(row!.willRenew, true);
    assert.ok(row!.lastEventAt! > day(-2));
  });

  it('believes each store while the other is down', async () => {
    const id = user('halfdown');
    await createTestUser(id);
    await reportedByStripe(await pay(id));
    subs.at(-1)!.cancel_at_period_end = true;
    down = 'api.revenuecat.com';
    await assert.rejects(refreshAccount(db, id));
    assert.equal(await stateOf(id), 'cancelled');
    down = 'api.stripe.com';
    purchases[id] = { showbook_monthly: purchase({ store: 'app_store' }) };
    await assert.rejects(refreshAccount(db, id));
    assert.equal(await stateOf(id), 'active');
  });

  it('looks again without a webhook', async () => {
    const id = user('check');
    await createTestUser(id);
    await pay(id);
    await db.update(users).set({ checkoutStartedAt: null }).where(eq(users.id, id));
    const seconds = (n: number) => day(n).getTime() / 1000;
    subs.at(-1)!.periodEnd = seconds(-0.1);
    await refreshAccount(db, id, { tell: true });
    // Stripe charges a renewal an hour or more late, so it stays open.
    assert.equal(await stateOf(id), 'active');
    assert.deepEqual(await checkSubscriptions(db), { checked: 0, failed: 0 });
    await age(id, day(-0.05));
    down = 'api.revenuecat.com';
    assert.deepEqual(await checkSubscriptions(db), { checked: 0, failed: 1 });
    assert.equal(await stateOf(id), 'active');
    down = null;
    subs.at(-1)!.periodEnd = seconds(30);
    await age(id, day(-0.05));
    assert.deepEqual(await checkSubscriptions(db), { checked: 1, failed: 0 });
    const [row] = await rowsOf(id);
    assert.equal(subscriptionState(row!, day(29)), 'active');
    // Once a day for one that is running, and never for one long over.
    await age(id, day(-1.1));
    assert.equal((await checkSubscriptions(db)).checked, 1);
    await db
      .update(userSubscriptions)
      .set({ updatedAt: day(-40), expiresAt: day(-40) })
      .where(eq(userSubscriptions.userId, id));
    assert.equal((await checkSubscriptions(db)).checked, 0);
  });
});

describe('a purchase nobody reported', () => {
  it('is found by the scheduled check, which failing accounts do not hold up', async () => {
    const id = user('lost');
    await createTestUser(id);
    await pay(id);
    assert.deepEqual(await checkSubscriptions(db), { checked: 1, failed: 0 });
    assert.equal(await stateOf(id), 'active');
    assert.deepEqual(await checkSubscriptions(db), { checked: 0, failed: 0 });

    // Opened the page and left: once an hour, for three days.
    const left = user('left');
    await createTestUser(left);
    await callerFor(left).subscription.checkout({ period: 'monthly' });
    const later = (hours: number) => new Date(Date.now() + hours * 3_600_000);
    assert.equal((await checkSubscriptions(db, later(0))).checked, 1);
    assert.equal((await checkSubscriptions(db, later(0.5))).checked, 0);
    down = 'api.stripe.com';
    assert.equal((await checkSubscriptions(db, later(2))).failed, 1);
    down = null;
    assert.equal((await checkSubscriptions(db, later(2.5))).checked, 0);
    // Only this account is left to look at.
    await db.delete(userSubscriptions);
    await db.delete(users).where(eq(users.id, id));
    assert.equal((await checkSubscriptions(db, later(70))).checked, 1);
    assert.equal((await checkSubscriptions(db, later(73))).checked, 0);
  });
});

describe('the EU and UK', () => {
  const holder = globalThis as unknown as { __showbookSender?: unknown };
  const before = holder.__showbookSender;
  beforeEach(() => {
    queued = installFakeSender();
  });
  afterEach(() => {
    holder.__showbookSender = before;
  });
  /** Runs the newest queued withdrawal. Returns the emails it sent. */
  const runQueued = async () => {
    const mails: WithdrawalEmail[] = [];
    const { queue, data } = queued.sent.at(-1)!;
    assert.equal(queue, 'billing/withdrawal');
    await runWithdrawal(db, data as WithdrawalJob, async (mail) => void mails.push(mail));
    return mails;
  };
  const from = (id: string, where: string) =>
    appRouter.createCaller(createContext({ session: { user: { id } }, country: where })).subscription;

  it('pays in the currency shown, and only when Stripe has the VAT inside it', async () => {
    const id = user('euro');
    await createTestUser(id);
    assert.equal((await from(id, 'SE').status())?.offer.monthly, 39);
    await from(id, 'SE').checkout({ period: 'yearly' });
    assert.equal(called('POST', '/checkout/sessions')[0]!.body.get('currency'), 'sek');
    await from(id, 'FR').checkout({ period: 'monthly' });
    assert.equal(called('POST', '/checkout/sessions').at(-1)!.body.get('currency'), 'eur');
    await from(id, 'US').checkout({ period: 'monthly' });
    assert.equal(called('POST', '/checkout/sessions').at(-1)!.body.get('currency'), 'usd');
    // Not priced in Stripe yet.
    await assert.rejects(from(id, 'GB').checkout({ period: 'monthly' }));
    await assert.rejects(from(id, 'NO').checkout({ period: 'monthly' }), /doesn't sell/);
    euroTax = 'exclusive';
    await assert.rejects(from(id, 'FR').checkout({ period: 'monthly' }));
  });

  it('can withdraw during the trial, after the first payment and after a yearly renewal', async () => {
    const id = user('window');
    await createTestUser(id);
    await reportedByStripe(await pay(id));
    const sub = subs.at(-1)!;
    const seconds = (n: number) => day(n).getTime() / 1000;
    const window = async (over: Partial<FakeSub>) => {
      Object.assign(sub, { trial_end: undefined, interval: 'month', paid: 0 }, over);
      const found = await from(id, 'US').withdrawal();
      return found && [found.refund?.amount ?? 0, Math.round((new Date(found.until).getTime() - Date.now()) / DAY_MS)];
    };
    const paidSince = (n: number) => ({ status: 'active', created: seconds(n - 14), trial_end: seconds(n), periodStart: seconds(n), paid: 349 });
    assert.deepEqual(await window({ status: 'trialing', created: seconds(-13), trial_end: seconds(1) }), [0, 1]);
    assert.deepEqual(await window(paidSince(-3)), [3.49, 11]);
    // The last day counts to its end.
    assert.deepEqual(await window(paidSince(-14.3)), [3.49, -0]);
    assert.equal(await window(paidSince(-16)), null);
    // A later month doesn't open another window. A later year does.
    const renewed = { ...paidSince(-300), periodStart: seconds(-2) };
    assert.equal(await window(renewed), null);
    assert.deepEqual(await window({ ...renewed, interval: 'year', paid: 2999 }), [29.99, 12]);
    // By the billing address, not by where the request comes from.
    country = 'US';
    assert.equal(await window(paidSince(-3)), null);
    assert.equal(await from(id, 'DE').withdrawal(), null);
    // Someone in Paris with a US card was shown euros and the right to withdraw.
    assert.deepEqual(await window({ ...paidSince(-3), currency: 'eur' }), [3.49, 11]);
  });

  it('refunds once, ends the subscription and access, and can be tried again', async () => {
    const id = user('withdraw');
    await createTestUser(id);
    await reportedByStripe(await pay(id));
    // From Sweden, and paid in kronor.
    Object.assign(subs.at(-1)!, { paid: 349, paidIn: 'sek' });
    // Not even queued: nothing happens.
    const sender = holder.__showbookSender as { send: unknown };
    const { send } = sender;
    sender.send = async () => {
      throw new Error('no queue');
    };
    await assert.rejects(from(id, 'DE').withdraw());
    sender.send = send;
    assert.equal(called('POST', '/refunds').length, 0);
    const both = await Promise.allSettled([from(id, 'DE').withdraw(), from(id, 'DE').withdraw()]);
    assert.equal(both.filter((r) => r.status === 'fulfilled').length, 1);
    // RevenueCat still lists it as running. It stays closed.
    await refreshAccount(db, id);
    const [refund] = called('POST', '/refunds');
    assert.equal(called('POST', '/refunds').length, 1);
    assert.equal(refund!.body.get('payment_intent'), `pi_${subs.at(-1)!.id}`);
    assert.equal(subs.at(-1)!.status, 'canceled');
    assert.equal(await stateOf(id), 'ended');
    // The job does it all again and sends the email.
    const { length } = reported;
    const mails = await runQueued();
    assert.deepEqual(mails.map((mail) => mail.refund), [{ amount: 3.49, currency: 'eur', paidIn: 'SEK' }]);
    // And tells RevenueCat.
    assert.deepEqual(reported.slice(length), [subs.at(-1)!.id]);
    assert.equal(queued.sent.length, 1);
    await assert.rejects(from(id, 'DE').withdraw(), /nothing to withdraw/);
    assert.equal((await callerFor(id).subscription.status())?.offer.trialDays, 0);
  });

  it('is finished by the job when the request fails half-way', async () => {
    for (const path of ['/refunds', '/receipts']) {
      const id = user(`halfway${path.slice(1)}`);
      await createTestUser(id);
      await reportedByStripe(await pay(id));
      const sub = subs.at(-1)!;
      sub.paid = 349;
      failing = path;
      const { finished } = await from(id, 'DE').withdraw();
      assert.equal(finished, path === '/receipts');
      // A failed refund doesn't leave it charging.
      assert.equal(sub.status, 'canceled');
      assert.equal(await stateOf(id), 'ended');
      // An outage is not a refusal: no email yet, and the queue tries again.
      if (path === '/refunds') await assert.rejects(runQueued(), /stripe answered 500/);
      failing = null;
      assert.equal((await runQueued()).length, 1);
      assert.equal(sub.status, 'canceled');
      assert.equal(await stateOf(id), 'ended');
      assert.equal(reported.at(-1), sub.id);
    }
  });

  it('keeps a sale that was billed in a country it does not sell in, and says so once', async () => {
    const id = user('elsewhere');
    await createTestUser(id);
    country = 'NO';
    const session = await pay(id);
    const twice = await logged(async () => {
      assert.equal(await reportedByStripe(session), 'done');
      assert.equal(await reportedByStripe(session), 'done');
    });
    assert.deepEqual(twice.filter((line) => line.startsWith('error')), ['error billing.sold_elsewhere NO nobody']);
    assert.equal((await rowsOf(id))[0]!.billedIn, 'NO');
    assert.equal(subs.at(-1)!.status, 'active');
    assert.equal(await stateOf(id), 'active');
    // Bought again, from somewhere else.
    subs.at(-1)!.status = 'canceled';
    await reportedByStripe(session, 'changed');
    country = 'DE';
    assert.deepEqual((await logged(async () => reportedByStripe(await pay(id)))).filter((line) => line.startsWith('error')), []);
    assert.equal((await rowsOf(id))[0]!.billedIn, 'DE');
  });

  it('finds where it was billed when the first event was lost', async () => {
    country = 'NO';
    const looks: ((id: string, session: string) => Promise<unknown>)[] = [
      (_, session) => reportedByStripe(session, 'paid'),
      (id) => refreshAccount(db, id),
    ];
    for (const [i, look] of looks.entries()) {
      const id = user(`lost-start-${i}`);
      await createTestUser(id);
      const session = await pay(id);
      await completeCheckout(db, session, id);
      const lines = await logged(() => look(id, session));
      assert.ok(lines.includes('error billing.sold_elsewhere NO nobody'), lines.join());
      assert.equal((await rowsOf(id))[0]!.billedIn, 'NO');
    }
  });

  it('says so when Stripe refuses the refund, and writes again once it takes it', async () => {
    const id = user('refused');
    await createTestUser(id);
    await reportedByStripe(await pay(id));
    subs.at(-1)!.paid = 349;
    failing = '/refunds';
    failingWith = { status: 400, code: 'charge_not_refundable' };
    await from(id, 'DE').withdraw();
    const [first] = await runQueued();
    assert.deepEqual([first!.refund?.amount, first!.refused, first!.late], [3.49, 'refused', false]);
    // Still refused: nothing new to say.
    assert.deepEqual(await runQueued(), []);
    failing = null;
    const [second] = await runQueued();
    assert.deepEqual([second!.refund?.amount, second!.refused, second!.late], [3.49, 'refused', true]);
    const { length } = queued.sent;
    assert.equal(length, 3);

    // The first email went out, and then the job itself failed: it starts over.
    queued.sent.push(queued.sent[0]!);
    const [again] = await runQueued();
    assert.deepEqual([again!.refused, again!.late], [null, false]);
    failing = '/refunds';
    failingWith = { status: 400, code: 'charge_disputed' };
    assert.equal((await runQueued())[0]!.refused, 'disputed');
  });

  it('refunds a payment that arrives during it or after it', async () => {
    const id = user('late');
    await createTestUser(id);
    await reportedByStripe(await pay(id));
    const sub = subs.at(-1)!;
    Object.assign(sub, { invoice: 'open', paid: 349, meanwhile: { invoice: 'paid' } });
    assert.deepEqual((await from(id, 'DE').withdraw()).refund, { amount: 3.49, currency: 'eur' });
    assert.equal(called('POST', '/refunds').length, 1);

    Object.assign(sub, { invoice: 'open', intent: 'pi_slow', meanwhile: {} });
    const first = (await runQueued())[0]!;
    assert.deepEqual([first.refund, first.open, first.late], [null, true, false]);
    // Still open, so it looks again, without ending what was bought since.
    sub.invoice = 'paid';
    const session = await pay(id, { purchase_date: new Date(), expires_date: day(30) });
    await reportedByStripe(session);
    const [second] = await runQueued();
    assert.deepEqual([second!.refund?.amount, second!.late], [3.49, true]);
    assert.equal(called('POST', '/refunds').at(-1)!.body.get('payment_intent'), 'pi_slow');
    assert.equal(await stateOf(id), 'active');
  });

  it('refunds nothing when nothing was paid', async () => {
    const id = user('withdrawtrial');
    await createTestUser(id);
    await reportedByStripe(await pay(id, { period_type: 'trial' }));
    assert.equal((await from(id, 'DE').withdraw()).refund, null);
    assert.equal(called('POST', '/refunds').length, 0);
    assert.equal(subs.at(-1)!.status, 'canceled');
  });
});

describe('reminders of a yearly payment', () => {
  it('go to buyers in the UK, once for each payment, before the promised day', async () => {
    const id = user('remind');
    await createTestUser(id);
    await callerFor(id).subscription.checkout({ period: 'yearly' });
    const { customer, metadata } = sessions.at(-1)!;
    const sub: FakeSub = { id: 'sub_y', customer, metadata, status: 'trialing', price: 'price_y', interval: 'year', currency: 'gbp' };
    subs.push(sub);
    const seen: RenewalReminder[] = [];
    const run = (now = new Date()) =>
      sendRenewalReminders(db, async (reminder) => void seen.push(reminder), now);
    const pays = async (expiresAt: Date, over: Partial<typeof userSubscriptions.$inferInsert> = {}) => {
      const row = { userId: id, store: 'stripe' as const, sandbox: true, productId: 'showbook_yearly', periodStartedAt: day(-1), expiresAt, ...over };
      await db.delete(userSubscriptions).where(eq(userSubscriptions.userId, id));
      await db.insert(userSubscriptions).values(row);
    };

    await pays(day(11.5), { isTrial: true });
    assert.deepEqual(await run(), { sent: 0, failed: 0 });
    const trialEnds = day(10.5);
    await pays(trialEnds, { isTrial: true });
    assert.deepEqual(await run(), { sent: 1, failed: 0 });
    assert.deepEqual(await run(), { sent: 0, failed: 0 });
    assert.deepEqual([seen[0]!.amount, seen[0]!.before, seen[0]!.currency], [24.99, null, 'gbp']);
    assert.equal(seen[0]!.chargedAt.getTime(), trialEnds.getTime());
    assert.equal(seen[0]!.nextAt.getUTCFullYear(), trialEnds.getUTCFullYear() + 1);

    // The renewal, at another price than last year's.
    Object.assign(sub, { status: 'active', paid: 1999 });
    await pays(day(36.5));
    assert.equal((await run()).sent, 0);
    const renews = day(35.5);
    await db.update(userSubscriptions).set({ expiresAt: renews }).where(eq(userSubscriptions.userId, id));
    const refuse = async () => { throw new Error('rate limited'); };
    assert.deepEqual(await sendRenewalReminders(db, refuse), { sent: 0, failed: 1 });
    assert.equal((await run()).sent, 1);
    const { isTrial, amount, before: last, chargedAt, late } = seen[1]!;
    assert.deepEqual({ isTrial, amount, last, chargedAt, late }, { isTrial: false, amount: 24.99, last: 19.99, chargedAt: renews, late: false });
    // Reading the account again doesn't bring a second one.
    sub.periodEnd = renews.getTime() / 1000;
    await db.update(userSubscriptions).set({ expiresAt: new Date(sub.periodEnd * 1000) }).where(eq(userSubscriptions.userId, id));
    await syncAccount(db, id);
    assert.equal((await rowsOf(id))[0]!.expiresAt.getTime(), renews.getTime());
    assert.equal((await run()).sent, 0);

    // Not one that is cancelled, monthly, unpaid or bought through Apple.
    for (const over of [
      { willRenew: false },
      { productId: 'showbook_monthly' },
      { paymentFailedAt: day(-1) },
      { store: 'app_store' as const },
    ]) {
      await pays(day(9), over);
      assert.equal((await run()).sent, 0);
    }
    // Cancelled in Stripe, and not heard of here yet. It can still be resumed.
    await pays(day(9));
    sub.cancel_at_period_end = true;
    assert.equal((await run()).sent, 0);
    sub.cancel_at_period_end = false;
    assert.equal((await run()).sent, 1);
    // Outside the UK Stripe's own emails are enough.
    sub.currency = 'eur';
    await pays(day(8));
    assert.equal((await run()).sent, 0);
    assert.ok((await rowsOf(id))[0]!.remindedFor);
    // A UK billing address counts in any money. This one is past the promised day.
    country = 'GB';
    await pays(day(7));
    assert.equal((await run()).sent, 1);
    assert.deepEqual([seen.at(-1)!.currency, seen.at(-1)!.amount, seen.at(-1)!.late], ['eur', 29.99, true]);
    // Feb 29 is charged on Feb 28 the year after.
    await pays(new Date('2028-02-29T12:00:00Z'));
    assert.equal((await run(new Date('2028-02-01T12:00:00Z'))).sent, 1);
    assert.equal(seen.at(-1)!.nextAt.toISOString(), '2029-02-28T12:00:00.000Z');
  });
});

describe('deleting the account', () => {
  it('stops the payments first, and refuses when it can neither do that nor queue it', async () => {
    const id = user('leave');
    await createTestUser(id);
    await completeCheckout(db, await pay(id), id);
    await callerFor(id).account.delete({ confirmation: 'DELETE' });
    assert.equal(subs[0]!.status, 'canceled');
    assert.equal(purchases[id], undefined);
    assert.equal((await db.select().from(users).where(inArray(users.id, [id]))).length, 0);

    const kept = user('kept');
    await createTestUser(kept);
    await completeCheckout(db, await pay(kept), kept);
    delete process.env.STRIPE_SECRET_KEY;
    await assert.rejects(
      callerFor(kept).account.delete({ confirmation: 'DELETE' }),
      /wasn't deleted/,
    );
    assert.equal(await customerOf(kept), subs[1]!.customer);
    process.env.STRIPE_SECRET_KEY = 'rk_test_x';
    down = 'api.stripe.com';
    await assert.rejects(closeBilling('someone', 'cus_1'), /stripe answered 500/);
  });
});

