import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { isSignedBy } from '../../../../packages/api/src/billing/http';

let on = true;
let result: string | Error = 'done';
let calls: unknown[] = [];
const run = (name: string) => async (_db: unknown, ...args: unknown[]) => {
  calls.push([name, ...args]);
  if (result instanceof Error) throw result;
  return result;
};
mock.module('@showbook/api', {
  namedExports: {
    isSignedBy,
    webBilling: () => (on ? {} : null),
    completeCheckout: run('checkout'),
    subscriptionChanged: run('changed'),
    chargeRefunded: run('refunded'),
    refreshAccount: run('refresh'),
    syncAccount: run('sync'),
    isRateLimited: () => false,
  },
});
mock.module('@showbook/db', { namedExports: { db: {} } });

let hooks: typeof import('../billing-webhooks');
let back: typeof import('../billing-return');
const saved = { ...process.env };
before(async () => {
  hooks = await import('../billing-webhooks');
  back = await import('../billing-return');
});
beforeEach(() => {
  on = true;
  result = 'done';
  calls = [];
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec';
  process.env.REVENUECAT_WEBHOOK_AUTH = 'Bearer pass';
  process.env.REVENUECAT_WEBHOOK_SIGNING_SECRET = 'rcsec';
});
afterEach(() => {
  process.env = { ...saved };
});

function signed(secret: string, header: string, event: unknown, extra: Record<string, string> = {}) {
  const body = typeof event === 'string' ? event : JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return new Request('https://x.test', {
    method: 'POST',
    body,
    headers: { [header]: `t=${t},v1=${v1}`, ...extra },
  });
}
const stripe = (event: unknown, secret = 'whsec') =>
  hooks.handleStripeWebhook(signed(secret, 'stripe-signature', event));
const revenueCat = (event: unknown, authorization = 'Bearer pass', secret = 'rcsec') =>
  hooks.handleRevenueCatWebhook(
    signed(secret, 'x-revenuecat-webhook-signature', event, { authorization }),
  );
const paid = (over: object = {}) => ({
  type: 'customer.subscription.created',
  created: 5,
  data: { object: { id: 'sub_1', status: 'trialing', metadata: { app: 'showbook' } } },
  ...over,
});

describe("Stripe's webhook", () => {
  it('records a new subscription, and asks for another try until it is saved', async () => {
    assert.equal((await stripe(paid())).status, 200);
    assert.deepEqual(calls, [['changed', 'sub_1', 'started', new Date(5000)]]);
    result = 'pending';
    assert.equal((await stripe(paid())).status, 503);
    result = new Error('down');
    assert.equal((await stripe(paid())).status, 500);
  });

  it('tells the start of a subscription from its later changes', async () => {
    const event = async (what: string, status: string, before?: string) => {
      calls = [];
      const object = { id: 'sub_1', status, metadata: { app: 'showbook' } };
      const previous_attributes = before ? { status: before } : {};
      await stripe({ type: `customer.subscription.${what}`, data: { object, previous_attributes } });
      return (calls[0] as unknown[])[2];
    };
    assert.equal(await event('created', 'active'), 'started');
    assert.equal(await event('created', 'incomplete'), 'changed');
    assert.equal(await event('updated', 'active', 'incomplete'), 'started');
    assert.equal(await event('updated', 'active', 'past_due'), 'paid');
    assert.equal(await event('updated', 'active'), 'changed');
    assert.equal(await event('updated', 'past_due', 'active'), 'changed');
    assert.equal(await event('deleted', 'canceled'), 'changed');
  });

  it('hears of payments and refunds', async () => {
    const invoice = (app: string) => ({
      type: 'invoice.paid',
      created: 5,
      data: {
        object: {
          id: 'in_1',
          customer: 'cus_1',
          parent: { subscription_details: { subscription: 'sub_1', metadata: { app } } },
        },
      },
    });
    await stripe(invoice('vpt'));
    assert.deepEqual(calls, []);
    await stripe(invoice('showbook'));
    await stripe({ type: 'charge.refunded', data: { object: { id: 'ch_1', customer: 'cus_1', metadata: {} } } });
    assert.deepEqual(calls, [['changed', 'sub_1', 'paid', new Date(5000)], ['refunded', 'cus_1', 'ch_1']]);
    result = 'pending';
    const again = { type: 'charge.refunded', data: { object: { id: 'ch_1', customer: 'cus_1' } } };
    assert.equal((await stripe(again)).status, 503);
  });

  it('accepts and ignores what is not ours', async () => {
    for (const event of [
      paid({ type: 'invoice.paid' }),
      paid({ type: 'checkout.session.completed' }),
      paid({ data: { object: { id: 'sub_1', metadata: { app: 'vpt' } } } }),
      paid({ data: { object: { id: 'sub_1', metadata: null } } }),
      { odd: true },
    ]) {
      assert.equal((await stripe(event)).status, 200);
    }
    assert.deepEqual(calls, []);
  });

  it('refuses a bad signature, a broken or oversized body, and everything when off', async () => {
    assert.equal((await stripe(paid(), 'wrong')).status, 401);
    assert.equal(
      (await hooks.handleStripeWebhook(new Request('https://x.test', { method: 'POST', body: '{}' })))
        .status,
      401,
    );
    assert.equal((await stripe('not json')).status, 400);
    assert.equal((await stripe('x'.repeat(600_000))).status, 413);
    on = false;
    assert.equal((await stripe(paid())).status, 404);
    on = true;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    assert.equal((await stripe(paid())).status, 404);
    assert.deepEqual(calls, []);
  });
});

describe("RevenueCat's webhook", () => {
  it('reads every account the event names', async () => {
    const event = { type: 'RENEWAL', app_user_id: 'a', original_app_user_id: 'b', aliases: ['a'] };
    assert.equal((await revenueCat({ event: { ...event, event_timestamp_ms: 5 } })).status, 200);
    const seen = { eventAt: new Date(5), movedAway: false };
    assert.deepEqual(calls, [['sync', 'a', seen], ['sync', 'b', seen]]);
    result = new Error('down');
    assert.equal((await revenueCat({ event })).status, 500);
  });

  it('ends the Apple purchases of the account they moved from', async () => {
    const event = { type: 'TRANSFER', transferred_from: ['old'], transferred_to: ['new'] };
    await revenueCat({ event });
    assert.deepEqual(calls, [
      ['sync', 'old', { eventAt: undefined, movedAway: true }],
      ['sync', 'new', { eventAt: undefined, movedAway: false }],
    ]);
  });

  it('needs both the password and the signature', async () => {
    const event = { event: { type: 'TEST', app_user_id: 'a' } };
    assert.equal((await revenueCat(event, 'Bearer no')).status, 401);
    assert.equal((await revenueCat(event, undefined, 'wrong')).status, 401);
    assert.equal((await revenueCat({ odd: true })).status, 200);
    delete process.env.REVENUECAT_WEBHOOK_SIGNING_SECRET;
    assert.equal((await revenueCat(event)).status, 404);
    assert.deepEqual(calls, []);
  });
});

describe("coming back from Stripe's pages", () => {
  it('waits only for a payment that was made or may have been', async () => {
    assert.equal(await back.finishCheckout('u', 'cs_1'), 'done');
    assert.deepEqual(calls, [['checkout', 'cs_1', 'u']]);
    for (const [answer, says] of [['pending', 'confirming'], ['not_paid', 'not_paid'], ['not_ours', 'done']] as const) {
      result = answer;
      assert.equal(await back.finishCheckout('u', 'cs_1'), says, answer);
    }
    result = new Error('down');
    assert.equal(await back.finishCheckout('u', 'cs_1'), 'confirming');
    calls = [];
    assert.equal(await back.finishCheckout('u', '../customers'), 'done');
    on = false;
    assert.equal(await back.finishCheckout('u', 'cs_1'), 'done');
    await back.refreshSubscription('u');
    assert.deepEqual(calls, []);
  });

  it('shows the page even when the refresh fails', async () => {
    result = new Error('down');
    await back.refreshSubscription('u');
    await back.refreshSubscription(undefined);
    assert.deepEqual(calls, [['refresh', 'u']]);
  });
});
