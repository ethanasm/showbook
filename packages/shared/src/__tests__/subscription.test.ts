import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isSubscriptionRequired,
  needsSubscription,
  subscribeLabel,
  subscriptionNotice,
  subscriptionStoreNote,
  subscriptionSummary,
  subscriptionTerms,
  subscriptionTestEvents,
  type SubscriptionOffer,
  type SubscriptionState,
  type SubscriptionStatus,
} from '../subscription';

const OFFER: SubscriptionOffer = { monthlyUsd: 2.99, yearlyUsd: 19.99, trialDays: 14 };
const NOW = new Date('2026-12-30T23:30:00Z');

function status(state: SubscriptionState): SubscriptionStatus {
  const running = !['none', 'included', 'ended'].includes(state);
  return {
    state,
    stores: running ? ['stripe'] : [],
    pretend: false,
    webCheckout: false,
    sandbox: running,
    period: running ? 'monthly' : null,
    endsAt: running ? '2027-01-30T23:30:00.000Z' : null,
    email: 'u@test.local',
    offer: OFFER,
  };
}

describe('who has to subscribe', () => {
  it('is only someone who never did or whose subscription ended', () => {
    const states: SubscriptionState[] = [
      'none', 'included', 'trial', 'active', 'cancelled', 'payment_problem', 'ended',
    ];
    assert.deepEqual(states.filter((state) => needsSubscription({ state })), ['none', 'ended']);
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
  });

  it('explains the states that need it', () => {
    for (const state of ['none', 'trial', 'active'] as const) {
      assert.equal(subscriptionNotice(status(state)), null);
    }
    assert.match(subscriptionNotice(status('included'))!, /free for good/);
    assert.match(subscriptionNotice(status('cancelled'))!, /until Jan 30, 2027/);
    assert.match(subscriptionNotice(status('payment_problem'))!, /after Jan 30, 2027/);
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
    assert.match(phone, /Then \$19\.99 a year, starting/);
    assert.match(phone, /your iPhone's Settings/);
    assert.equal(subscribeLabel(OFFER), 'Start 14-day free trial');
  });

  it('say that it is charged today when there is no trial', () => {
    const offer = { ...OFFER, trialDays: 0 };
    assert.equal(
      subscriptionTerms(offer, 'monthly', 'iphone', NOW)[0],
      '$2.99 a month, charged today and every month until you cancel.',
    );
    assert.match(subscriptionTerms(offer, 'yearly', 'web', NOW)[0]!, /charged today and every year/);
    assert.equal(subscribeLabel(offer), 'Subscribe');
  });
});

describe('subscriptionTestEvents', () => {
  it('offers only what can follow each state', () => {
    const events = (state: SubscriptionState) => subscriptionTestEvents(state).map((e) => e.event);
    assert.deepEqual(events('trial'), ['trial_ends', 'payment_failed', 'cancel', 'end']);
    assert.deepEqual(events('active'), ['cancel', 'payment_failed', 'end']);
    assert.deepEqual(events('cancelled'), ['resume', 'end']);
    assert.deepEqual(events('payment_problem'), ['payment_fixed', 'end']);
    assert.deepEqual(events('none'), []);
  });
});
