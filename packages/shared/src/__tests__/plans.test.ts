import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  followsProblem,
  passCoverage,
  passCutoff,
  passLead,
  passPlace,
  passWhen,
  planCard,
  planChoice,
  planNotice,
  planSummary,
  proLine,
  reviewLabel,
  reviewLines,
  showPassCard,
  type PassShow,
} from '../plans';
import type { SubscriptionState, SubscriptionStatus, SubscriptionStore } from '../subscription';

const day = 'Sat, Feb 20, 2027';

test('the cutoff says when the pass ends, and what a ticket changes', () => {
  const until = `${day} · 7 PM PT`;
  assert.deepEqual(passCutoff({ until, ticketed: false }, false), {
    title: `Would cover through ${until}`,
    detail: 'Confirm a ticket before then to extend through at least noon the next day.',
  });
  assert.match(passCutoff({ until, ticketed: true }, true).title, /^Active through/);
  assert.match(passCutoff({ until, ticketed: true }, true).detail, /whichever is later/);
  assert.match(passCutoff({ until: null, ticketed: false }, true).detail, /new date/);
});

test('a row leads with the start, then the seat, and says when neither is known', () => {
  assert.equal(passLead({ day, start: '1 PM PT', seat: 'GA' }), `1 PM PT · ${day}`);
  assert.equal(passLead({ day, start: null, seat: 'GA' }), `GA · ${day}`);
  assert.equal(passLead({ day, start: null, seat: null }), `Time pending · ${day}`);
  assert.equal(passWhen({ day, start: null }), `${day} · Time pending`);
  const festival = 'Sat, Feb 20 to Mon, Feb 22, 2027';
  assert.equal(passLead({ day: festival, start: null, seat: null }), festival);
  assert.equal(passWhen({ day: festival, start: null }), festival);
  assert.equal(passPlace({ place: 'Fox', start: '1 PM PT', seat: 'Row F' }), 'Fox · Row F');
  assert.equal(passPlace({ place: 'Fox', start: null, seat: 'Row F' }), 'Fox');
});

test('a pass names only what it does for that show', () => {
  const plan = { emailImport: true, passEmails: 2 };
  const before = passCoverage({ setlist: false }, plan, false);
  assert.deepEqual([before.worthIt, before.lines.map((l) => l.included)], [true, [true, false]]);
  assert.match(before.lines[0]!.detail, /up to 5 emails/);
  assert.match(passCoverage({ setlist: false }, plan, true).lines[0]!.detail, /^2 of 5 emails used/);
  assert.match(passCoverage({ setlist: true }, { ...plan, emailImport: false }, false).lines[0]!.title, /setlist/);
  assert.equal(passCoverage({ setlist: false }, { ...plan, emailImport: false }, false).worthIt, false);
  assert.match(proLine({ emailImport: true }), /by email/);
  assert.doesNotMatch(proLine({ emailImport: false }), /imports/);
});

test('the prices say what is due, and a trial says so before it is chosen', () => {
  const offer = { currency: 'usd' as const, monthly: 2.99, yearly: 24.99, trialDays: 0 };
  const now = new Date('2027-01-02T12:00:00Z');
  assert.deepEqual(planChoice(offer, 'yearly'), { price: '$24.99 / year', billed: 'Billed annually · USD' });
  assert.equal(reviewLabel(offer, 'yearly'), 'Review $24.99 yearly');
  assert.deepEqual(reviewLines(offer, 'monthly', 'iphone', now), [
    { label: 'Due today', value: '$2.99' },
    { label: 'Renews', value: 'Every month' },
  ]);
  const trial = { ...offer, trialDays: 14 };
  assert.equal(planChoice(trial, 'monthly').billed, 'Free for 14 days, then billed monthly');
  assert.deepEqual(reviewLines(trial, 'yearly', 'iphone', now).slice(0, 2), [
    { label: 'Due today', value: 'Nothing' },
    { label: 'Due Jan 16, 2027', value: '$24.99' },
  ]);
  // On the website US tax comes on top, and the rows say so like the terms do.
  assert.equal(reviewLines(offer, 'yearly', 'web', now)[0]!.value, '$24.99 plus tax');
  assert.equal(reviewLines(trial, 'yearly', 'web', now)[1]!.value, '$24.99 plus tax');
  assert.equal(reviewLines({ ...offer, currency: 'eur' }, 'yearly', 'web', now)[0]!.value, '€24.99');
  // Apple's price is in the store's own currency, whatever `currency` says.
  assert.deepEqual(planChoice({ ...offer, storePrice: 'CA$34.99' }, 'yearly'), {
    price: 'CA$34.99 / year',
    billed: 'Billed annually',
  });
});

test('losing Pro never reads as losing the shows', () => {
  const endsAt = '2027-01-30T12:00:00.000Z';
  for (const state of ['cancelled', 'unpaid', 'ended'] as const) {
    assert.match(planNotice({ state, endsAt })!, /Free Logbook keeps working/);
  }
  assert.match(planNotice({ state: 'payment_problem', endsAt })!, /keep Pro after Jan 30, 2027/);
  assert.match(planNotice({ state: 'included', endsAt: null })!, /free for good/);
  assert.equal(planNotice({ state: 'none', endsAt: null }), null);
});

test('the settings row names the plan', () => {
  const pass = { title: 'Wilco' } as NonNullable<Parameters<typeof planSummary>[0]['pass']>;
  assert.equal(planSummary({ tier: 'free', pass: null }), 'Free Logbook');
  assert.equal(planSummary({ tier: 'pass', pass }), 'Free pass on Wilco');
  assert.equal(planSummary({ tier: 'pro', pass: null }), 'Showbook Pro');
});

const endsAt = '2027-01-30T12:00:00.000Z';
const card = (
  state: SubscriptionState,
  stores: [SubscriptionStore, SubscriptionState][] = [],
  webRefunded = false,
) =>
  planCard({
    subscription: { state, endsAt } as SubscriptionStatus,
    stores: stores.map(([store, each]) => ({ store, state: each, endsAt })),
    webRefunded,
  });

test('the subscription card says what one store has', () => {
  assert.match(card('active', [['stripe', 'active']]).text!, /^Renews Jan 30, 2027\. Review your rate/);
  assert.match(card('trial', [['stripe', 'trial']]).text!, /first charge is on Jan 30, 2027/);
  assert.match(card('cancelled', [['stripe', 'cancelled']]).text!, /Pro until Jan 30, 2027/);
  assert.match(card('payment_problem', [['app_store', 'payment_problem']], true).warning!.detail, /after Jan 30, 2027/);
  assert.deepEqual(card('active', [['stripe', 'active']]).manage.map((m) => m.title), ['Manage billing']);
  const lost = card('unpaid', [['stripe', 'unpaid']]);
  assert.deepEqual([lost.title, lost.warning?.title], ['Free Logbook', 'Renewal unsuccessful']);
  const lifetime = card('included');
  assert.deepEqual([lifetime.title, lifetime.manage], ['Lifetime access', []]);
});

test('the subscription card keeps two stores apart', () => {
  const both = card('active', [['app_store', 'active'], ['stripe', 'trial']]);
  assert.match(both.text!, /overlapping renewals/);
  assert.deepEqual(both.manage.map((m) => m.title), ['Manage Apple subscription', 'Manage web subscription']);
  // One already cancelled won't overlap.
  assert.match(card('active', [['app_store', 'active'], ['stripe', 'cancelled']]).text!, /Apple renews .* Web ends /);
  assert.match(card('active', [['app_store', 'active']], true).text!, /web purchase was refunded.*Apple subscription is still active/);
  // Bought again on the website after a refund: nothing to explain.
  assert.match(card('active', [['stripe', 'active']], true).text!, /^Renews/);
  const one = card('active', [['app_store', 'active'], ['stripe', 'unpaid']]);
  assert.match(one.text!, /^Your web renewal was unsuccessful\. Your Apple subscription is still active/);
  // What is left is running out too, so the end has to be there.
  for (const last of [
    card('cancelled', [['app_store', 'cancelled'], ['stripe', 'unpaid']]),
    card('cancelled', [['app_store', 'cancelled']], true),
  ])
    assert.match(last.text!, /Your Apple subscription ends Jan 30, 2027\.$/);
});

test('a payment that failed in one of two stores is never hidden by the other', () => {
  const paying = card('active', [['app_store', 'active'], ['stripe', 'payment_problem']]);
  assert.equal(paying.text, 'Your Apple subscription is still active.');
  assert.match(paying.warning!.detail, /keep your web subscription after Jan 30, 2027/);
  const ending = card('payment_problem', [['app_store', 'cancelled'], ['stripe', 'payment_problem']]);
  assert.match(ending.text!, /^Your Apple subscription ends Jan 30/);
  assert.match(ending.warning!.detail, /your web subscription/);
  const both = card('payment_problem', [['app_store', 'payment_problem'], ['stripe', 'payment_problem']]);
  assert.equal(both.text, null);
  assert.match(both.warning!.detail, /your Apple subscription after .* and your web subscription after/);
  const worst = card('payment_problem', [['app_store', 'payment_problem'], ['stripe', 'unpaid']]);
  assert.equal(worst.text, 'Your web renewal was unsuccessful.');
  assert.match(worst.warning!.detail, /your Apple subscription/);
});

test('a choice of follows names only what is over', () => {
  const limits = { artists: 3, venues: 1 };
  assert.equal(followsProblem({ artists: 3, venues: 1 }, limits), null);
  assert.equal(followsProblem({ artists: 0, venues: 2 }, limits), 'Choose up to 1 venue.');
  assert.equal(followsProblem({ artists: 4, venues: 2 }, limits), 'Choose up to 3 artists and 1 venue.');
});

test('the pass on a show page says whose pass it is', () => {
  const here = { id: 'a', date: '2027-02-20', over: false };
  const free = { tier: 'free', pass: null, passAvailable: true } as const;
  const pass = { id: 'a', title: 'Wilco', until: `${day} · 7 PM PT` } as PassShow;
  assert.equal(showPassCard(free, here)?.link, 'Preview coverage');
  assert.equal(showPassCard(free, { ...here, date: null }), null);
  assert.equal(showPassCard(free, { ...here, over: true }), null);
  assert.equal(showPassCard(null, here), null);
  assert.equal(showPassCard({ ...free, tier: 'pro' }, here), null);
  const held = { tier: 'pass', pass, passAvailable: false } as const;
  assert.equal(showPassCard(held, here)?.text, `Active through ${day} · 7 PM PT.`);
  // Postponed without a date: the pass still covers it.
  assert.match(showPassCard({ ...held, pass: { ...pass, until: null } }, { ...here, date: null })!.text, /new date/);
  assert.equal(showPassCard(held, { ...here, id: 'b' })?.text, 'Your pass covers Wilco.');
  assert.equal(showPassCard({ ...free, passAvailable: false }, here)?.text, 'Your free pass has ended.');
});
