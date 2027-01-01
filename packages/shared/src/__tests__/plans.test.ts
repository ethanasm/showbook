import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passBenefits, passCutoff, planNotice, planSummary, proBenefits } from '../plans';

const noon = 'noon PST on Sun, Feb 21';

test('the cutoff says when the pass ends, and what a ticket changes', () => {
  assert.equal(
    passCutoff({ until: '7 PM PST on Sat, Feb 20', untilWithTicket: noon }),
    `It lasts until 7 PM PST on Sat, Feb 20. Add your ticket before then and it lasts until ${noon}.`,
  );
  assert.equal(passCutoff({ until: noon, untilWithTicket: null }), `It lasts until ${noon}.`);
  assert.match(passCutoff({ until: null, untilWithTicket: null }), /new date/);
});

test('emailed tickets are only promised where they can be forwarded', () => {
  const mentions = (lines: string[]) => lines.some((line) => /email.* you forward/.test(line));
  assert.ok(mentions(proBenefits({ emailImport: true })));
  assert.ok(!mentions(proBenefits({ emailImport: false })));
  assert.match(passBenefits({ setlist: false }, { emailImport: true }).join(), /^Tickets read from up to 5 emails/);
});

test('a pass promises a setlist only where there are songs', () => {
  assert.match(passBenefits({ setlist: true }, { emailImport: false }).join(), /setlist/);
  assert.deepEqual(passBenefits({ setlist: false }, { emailImport: false }), []);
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
