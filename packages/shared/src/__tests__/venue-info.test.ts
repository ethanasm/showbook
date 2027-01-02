import assert from 'node:assert/strict';
import { test } from 'node:test';
import { curfewIn, forecastWait, shortRules, venueInfo, type KeptNews } from '../utils/venue-info';

const about = { headliner: 'Golden Hour', production_name: null, venue_name: null, venue_city: null, date: null, time: null, link: null };
const email = (...instructions: string[]): KeptNews => ({ id: '1', savedAt: '2027-02-20T17:34:00.000Z', update: { ...about, kind: 'info', instructions } });
const guide = { address: '2001 Gayley Rd', entryGuide: 'Clear bags only. No glass.', guideCheckedAt: '2027-02-20T10:45:00.000Z' };

test('a curfew is read only when the message names one', () => {
  assert.equal(curfewIn(['Clear bags only.', 'Curfew is 11 p.m.']), '23:00');
  assert.equal(curfewIn(['There is a 10:30 PM curfew at the park']), '22:30');
  assert.equal(curfewIn(['Curfew: midnight']), '00:00');
  assert.equal(curfewIn(['Curfew is 11 PM, or midnight on Friday']), null);
  assert.equal(curfewIn(['Curfew for anyone under 18 is 10 PM']), null);
  assert.equal(curfewIn(['Doors open at 6:30 PM. Strict curfew applies.']), null);
  assert.equal(curfewIn([]), null);
});

test('the card gets whole sentences, and a long one is cut at a word', () => {
  assert.equal(shortRules('Clear bags only. No glass.'), 'Clear bags only. No glass.');
  const long = `No outside food. ${'Bags are searched at every gate. '.repeat(8)}`;
  assert.ok(shortRules(long).length <= 150 && shortRules(long).endsWith('gate.'));
  const one = shortRules('word '.repeat(60));
  assert.ok(one.length <= 151 && one.endsWith('word…'));
});

test('the email about this show wins over the guide, and the curfew has a line of its own', () => {
  const info = venueInfo(guide, [email('Use the North gate.', 'Curfew 11 PM.', 'No umbrellas')]);
  assert.equal(info.curfew, '23:00');
  assert.deepEqual(info.rules, {
    text: 'Use the North gate · No umbrellas',
    full: 'Use the North gate.\nCurfew 11 PM.\nNo umbrellas',
    from: 'email',
    checkedAt: '2027-02-20T17:34:00.000Z',
  });
});

test('only the curfew’s own sentence leaves the rules', () => {
  const info = venueInfo(guide, [email('No re-entry. Curfew is 11 PM. Bring a photo ID.')]);
  assert.deepEqual([info.curfew, info.rules?.text, info.rules?.from], ['23:00', 'No re-entry · Bring a photo ID', 'email']);
  assert.equal(venueInfo(guide, [email('No bags; no glass; curfew is 11 PM.')]).rules?.text, 'No bags · no glass');
});

test('an email saved for another night says nothing about this one', () => {
  const info = venueInfo(guide, [{ ...email('No umbrellas.', 'Curfew 11 PM.'), otherNight: true }]);
  assert.deepEqual([info.curfew, info.rules?.from], [null, 'guide']);
});

test('a forecast is asked for again as it runs out', () => {
  const wait = (data?: { validUntil: string } | null) => forecastWait({ state: { data } });
  const soon = wait({ validUntil: new Date(Date.now() + 5 * 60_000).toISOString() });
  assert.ok(soon > 4.9 * 60_000 && soon <= 5 * 60_000 + 1_000);
  assert.equal(wait({ validUntil: '2020-01-01T00:00:00Z' }), 60_000);
  assert.equal(wait(null), 15 * 60_000);
});

test('without an email the guide speaks, and never for a curfew', () => {
  const info = venueInfo({ ...guide, entryGuide: 'Curfew 11 PM. No glass.' }, []);
  assert.equal(info.curfew, null);
  assert.equal(info.rules?.from, 'guide');
  assert.equal(info.address, '2001 Gayley Rd');
  assert.deepEqual(venueInfo({}, []), { address: null, curfew: null, rules: null });
  // An email with nothing but a curfew leaves the guide's rules in place.
  assert.equal(venueInfo(guide, [email('Curfew 11 PM')]).rules?.from, 'guide');
});
