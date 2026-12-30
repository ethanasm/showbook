import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSubscriptionRequired,
  canSubscribe,
  needsSubscription,
  subscribeLabel,
  subscriptionNotice,
  subscriptionStoreNote,
  subscriptionSummary,
  subscriptionPrice,
  subscriptionRefund,
  subscriptionTerms,
  subscriptionTestEvents,
  subscriptionThanks,
  type SubscriptionOffer,
  type SubscriptionState,
  type SubscriptionStatus,
} from '../subscription';

const OFFER: SubscriptionOffer = {
  currency: 'usd',
  monthly: 2.99,
  yearly: 24.99,
  trialDays: 14,
};
const NOW = new Date('2026-12-30T23:30:00Z');

function status(state: SubscriptionState): SubscriptionStatus {
  const running = !['none', 'included', 'ended'].includes(state);
  return {
    state,
    stores: running ? ['stripe'] : [],
    pretend: false,
    webCheckout: false,
    soldOnWeb: true,
    appStoreKey: null,
    sandbox: running,
    testMode: true,
    period: running ? 'monthly' : null,
    endsAt: running ? '2027-01-30T23:30:00.000Z' : null,
    email: 'u@test.local',
    offer: OFFER,
  };
}

describe('who has to subscribe', () => {
  it('is only someone who never did, or whose subscription ended or is unpaid', () => {
    const states: SubscriptionState[] = [
      'none', 'included', 'trial', 'active', 'cancelled', 'payment_problem', 'unpaid', 'ended',
    ];
    assert.deepEqual(states.filter((state) => needsSubscription({ state })), ['none', 'unpaid', 'ended']);
    // A store is still trying to charge for the unpaid one.
    assert.deepEqual(states.filter((state) => canSubscribe({ state })), ['none', 'ended']);
    // Null while the subscription is off.
    assert.equal(needsSubscription(null), false);
    assert.equal(needsSubscription(undefined), false);
  });

  it('recognises the refusal and nothing else', () => {
    assert.equal(isSubscriptionRequired({ data: { subscriptionRequired: true } }), true);
    for (const other of [null, undefined, new Error('x'), { data: null }, { data: { code: 'FORBIDDEN' } }]) {
      assert.equal(isSubscriptionRequired(other), false);
    }
  });
});

describe('where the account stands', () => {
  it('has a line for each state', () => {
    const line = (state: SubscriptionState) => subscriptionSummary(status(state));
    assert.equal(line('none'), 'Not subscribed');
    assert.equal(line('ended'), 'Ended');
    assert.equal(line('included'), 'Free with your account');
    assert.equal(line('trial'), 'Free trial, first charge Jan 30, 2027');
    assert.equal(line('active'), 'Renews Jan 30, 2027');
    assert.equal(line('cancelled'), 'Cancelled, ends Jan 30, 2027');
    assert.equal(line('payment_problem'), 'Payment failed, ends Jan 30, 2027');
    assert.equal(line('unpaid'), 'Payment failed');
  });

  it('explains the states that need it', () => {
    for (const state of ['none', 'trial', 'active'] as const) {
      assert.equal(subscriptionNotice(status(state)), null);
    }
    assert.match(subscriptionNotice(status('included'))!, /free for good/);
    assert.match(subscriptionNotice(status('cancelled'))!, /until Jan 30, 2027/);
    assert.match(subscriptionNotice(status('payment_problem'))!, /after Jan 30, 2027/);
    assert.match(subscriptionNotice(status('unpaid'))!, /Update your payment method/);
    assert.match(subscriptionNotice(status('ended'))!, /still here/);
  });

  it('says where it is paid for', () => {
    assert.equal(subscriptionStoreNote({ stores: [] }), null);
    assert.match(subscriptionStoreNote({ stores: ['stripe'] })!, /on the website/);
    assert.match(subscriptionStoreNote({ stores: ['app_store'] })!, /through Apple/);
    assert.match(subscriptionStoreNote({ stores: ['app_store', 'stripe'] })!, /two subscriptions/);
  });
});

describe('the terms', () => {
  it('name the first charge, the price and how to cancel', () => {
    assert.deepEqual(subscriptionTerms(OFFER, 'monthly', 'web', NOW), [
      'Free for 14 days. Then $2.99 a month plus tax where it applies, starting Jan 13, 2027, until you cancel.',
      'Cancel before Jan 13, 2027 and you pay nothing. Cancel any time in Showbook under Settings, Manage subscription.',
    ]);
    const phone = subscriptionTerms(OFFER, 'yearly', 'iphone', NOW).join(' ');
    assert.match(phone, /Then \$24\.99 a year, starting/);
    // Apple can charge for a trial cancelled in its last day.
    assert.match(phone, /Cancel at least 24 hours before the trial ends and you pay nothing\./);
    assert.match(phone, /your iPhone's Settings/);
    assert.equal(subscribeLabel(OFFER, 'monthly'), 'Start free trial, then $2.99 a month');
  });

  it('give the time to cancel of the store that charges first', () => {
    const line = (stores: SubscriptionStatus['stores']) =>
      subscriptionThanks({ ...status('trial'), stores }, 'Me')!.lines[0];
    const web = 'Your free trial has started. The first charge is on Jan 30, 2027, unless you cancel before then.';
    const apple = web.replace('before then', 'at least 24 hours before the trial ends');
    assert.equal(line(['stripe']), web);
    assert.equal(line(['stripe', 'app_store']), web);
    assert.equal(line(['app_store']), apple);
    assert.equal(line(['app_store', 'stripe']), apple);
  });

  it('say that it is charged today when there is no trial', () => {
    const offer = { ...OFFER, trialDays: 0 };
    assert.equal(
      subscriptionTerms(offer, 'monthly', 'iphone', NOW)[0],
      '$2.99 a month, charged today and every month until you cancel.',
    );
    assert.match(subscriptionTerms(offer, 'yearly', 'web', NOW)[0]!, /charged today and every year/);
    assert.equal(subscribeLabel(offer, 'yearly'), 'Subscribe and pay $24.99 a year');
  });

  it('include VAT, the right to withdraw and the reminders in euros and pounds', () => {
    const euro: SubscriptionOffer = { ...OFFER, currency: 'eur', monthly: 3.49, yearly: 29.99 };
    assert.deepEqual(subscriptionTerms(euro, 'yearly', 'web', NOW), [
      'Free for 14 days. Then €29.99 a year, VAT included, starting Jan 13, 2027, until you cancel.',
      'Cancel before Jan 13, 2027 and you pay nothing. Cancel any time in Showbook under Settings, Manage subscription.',
      'You can withdraw within 14 days of subscribing, the first payment and each yearly renewal for a full refund.',
      'You get an email reminder before the trial ends and before each yearly renewal.',
    ]);
    const krona: SubscriptionOffer = { ...OFFER, currency: 'sek', monthly: 39, yearly: 299 };
    assert.match(subscriptionTerms(krona, 'monthly', 'web', NOW).join(' '), /39 kr a month, VAT included.*withdraw within 14 days/);
    assert.equal(subscribeLabel({ ...krona, currency: 'pln', monthly: 14.99 }, 'monthly'), 'Start free trial, then 14.99 zł a month');
    assert.equal(subscriptionPrice({ ...krona, currency: 'huf', yearly: 9990 }, 'yearly'), '9,990 Ft a year');
    assert.equal(subscriptionRefund({ amount: 3.49, currency: 'eur' }), '€3.49');
    assert.equal(subscriptionRefund({ amount: 3.49, currency: 'eur', paidIn: 'SEK' }), '€3.49 (in SEK, as you paid it)');
    const pound: SubscriptionOffer = { ...OFFER, currency: 'gbp', trialDays: 0 };
    assert.deepEqual(subscriptionTerms(pound, 'monthly', 'iphone', NOW), [
      '£2.99 a month, VAT included, charged today and every month until you cancel.',
      "Cancel any time in your iPhone's Settings, under your name and Subscriptions.",
      'You can withdraw within 14 days of subscribing for a full refund from Apple.',
    ]);
    // Stripe writes to monthly subscribers twice a year only in the UK.
    assert.equal(subscriptionTerms(pound, 'monthly', 'web', NOW).at(-1), 'You get an email reminder about every six months.');
    // UK law wants the days named. The job in packages/api/src/billing/reminders.ts keeps to them.
    assert.equal(
      subscriptionTerms({ ...pound, trialDays: 14 }, 'yearly', 'web', NOW).at(-1),
      'You get an email reminder 10 days before the trial ends and 35 days before each yearly renewal.',
    );
    assert.match(
      subscriptionTerms({ ...pound, trialDays: 7 }, 'yearly', 'web', NOW).at(-1)!,
      /reminder before the trial ends and 35 days/,
    );
    assert.equal(
      subscriptionTerms(euro, 'monthly', 'web', NOW).at(-1),
      'You get an email reminder before the trial ends and about once a year.',
    );
    assert.equal(subscribeLabel(euro, 'monthly'), 'Start free trial, then €3.49 a month');
  });
});

describe('subscriptionTestEvents', () => {
  it('offers only what can follow each state', () => {
    const events = (state: SubscriptionState) => subscriptionTestEvents(state).map((e) => e.event);
    assert.deepEqual(events('trial'), ['trial_ends', 'payment_failed', 'cancel', 'end']);
    assert.deepEqual(events('active'), ['cancel', 'payment_failed', 'end']);
    assert.deepEqual(events('cancelled'), ['resume', 'end']);
    assert.deepEqual(events('payment_problem'), ['payment_fixed', 'end']);
    assert.deepEqual(events('unpaid'), ['payment_fixed', 'end']);
    assert.deepEqual(events('none'), []);
  });
});
