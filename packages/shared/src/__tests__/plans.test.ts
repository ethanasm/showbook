import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  passCoverage,
  passCutoff,
  passLead,
  passPlace,
  passWhen,
  planChoice,
  planNotice,
  planSummary,
  proLine,
  reviewLabel,
  reviewLines,
} from '../plans';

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
