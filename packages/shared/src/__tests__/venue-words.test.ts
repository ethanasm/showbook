import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { directionsUrl, placeOf } from '../utils/show-night';
import {
  coverageCard, dateProblem, DATE_WORDS, followLimitOf, followLimitWords, officialPage, runRange, type CoverageFacts,
} from '../venue-words';

const NOW = new Date('2027-03-01T17:00:00Z');
const facts = (over: Partial<CoverageFacts> = {}): CoverageFacts => ({
  level: 'performances', source: 'official', checkedAt: '2027-03-01T16:00:00Z', delayed: false, waiting: false, timeZone: 'America/Los_Angeles', places: null, ...over,
});

describe('coverageCard', () => {
  it('says where a venue’s shows come from and when it was asked', () => {
    assert.deepEqual(coverageCard(facts(), NOW), { kicker: 'Automatic updates', line: 'Official listing · Checked today at 8 AM PT', places: null });
    assert.equal(coverageCard(facts({ level: 'productions' }), NOW).kicker, 'Production listings');
    assert.equal(coverageCard(facts({ source: 'ticketmaster', checkedAt: '2027-02-28T16:00:00Z' }), NOW).line, 'Ticketmaster · Checked yesterday at 8 AM PT');
    assert.equal(coverageCard(facts({ checkedAt: '2027-02-20T17:30:00Z' }), NOW).line, 'Official listing · Checked Feb 20, 9:30 AM PT');
    assert.equal(coverageCard(facts({ source: 'ticketmaster', checkedAt: null }), NOW).line, 'Ticketmaster · No shows listed yet');
    assert.equal(coverageCard(facts({ source: 'ticketmaster', checkedAt: null, waiting: true }), NOW).line, 'Ticketmaster · Starts when you follow');
  });

  it('says how old a silent source is, and that nobody lists a venue', () => {
    const late = coverageCard(facts({ delayed: true, checkedAt: '2027-02-26T17:00:00Z' }), NOW);
    assert.deepEqual([late.kicker, late.line], ['Updates delayed', 'Last good check · Feb 26, 9 AM PT']);
    assert.equal(coverageCard(facts({ level: 'manual', source: null, checkedAt: null }), NOW).kicker, 'Manual tracking');
  });

  it('mentions the limit only once it is reached', () => {
    assert.equal(coverageCard(facts({ places: { active: 0, max: 1 } }), NOW).places, null);
    assert.equal(coverageCard(facts({ places: { active: 1, max: 1 } }), NOW).places, '1 of 1 venue in use');
    assert.equal(coverageCard(facts({ places: { active: 2, max: 2 } }), NOW).places, '2 of 2 venues in use');
  });
});

it('takes only an https page that anyone could open', () => {
  assert.equal(officialPage(' https://playhouse.example/season '), 'https://playhouse.example/season');
  for (const bad of ['', 'playhouse', 'http://playhouse.example', 'https://localhost/x', 'https://10.0.0.1/', 'https://me:pw@playhouse.example', `https://playhouse.example/${'a'.repeat(2000)}`]) {
    assert.equal(officialPage(bad), null, bad);
  }
});

describe('the follow limit', () => {
  const limit = { kind: 'venues' as const, max: 1, active: [{ id: 'a', name: 'The Independent' }], wanted: 'The Chapel' };

  it('is read from a refused follow and nothing else', () => {
    assert.equal(followLimitOf({ data: { followLimit: limit } }), limit);
    assert.equal(followLimitOf({ data: { followLimit: { ...limit, active: [] } } }), null);
    for (const other of [null, new Error('offline'), { data: null }, { data: { code: 'FORBIDDEN' } }]) assert.equal(followLimitOf(other), null);
  });

  it('names what gives way when it is one, and asks when it is several', () => {
    const one = followLimitWords(limit);
    assert.equal(one.text, 'Keep following The Independent or switch to The Chapel. Your shows stay saved.');
    assert.equal(one.keep, 'Keep The Independent');
    const artists = followLimitWords({ kind: 'artists', max: 3, active: [{ id: '1', name: 'A' }, { id: '2', name: 'B' }], wanted: null });
    assert.equal(artists.text, 'Free Logbook follows 3 artists. Choose the one to set aside for the new artist. Your shows stay saved.');
    assert.equal(artists.keep, 'Keep these artists');
  });
});

it('writes a run with each year it needs', () => {
  assert.equal(runRange(null, null), null);
  assert.equal(runRange('2026-12-11', '2027-02-06'), 'Dec 11, 2026 – Feb 6, 2027');
  assert.equal(runRange('2027-06-04', '2027-06-20'), 'Jun 4 – Jun 20, 2027');
  assert.equal(runRange('2027-06-04', '2027-06-04'), 'Jun 4, 2027');
});

it('refuses a typed date that is missing or outside the run', () => {
  const run = { runStart: '2026-12-11', runEnd: '2027-02-06' };
  assert.equal(dateProblem({ date: '2027-01-02', time: null }, run), DATE_WORDS.missing);
  assert.equal(dateProblem({ date: '2027-02-07', time: '19:30' }, run), DATE_WORDS.outside);
  assert.equal(dateProblem({ date: '2026-12-10', time: '19:30' }, run), DATE_WORDS.outside);
  assert.equal(dateProblem({ date: '2027-02-06', time: '19:30' }, run), null);
  assert.equal(dateProblem({ date: '2029-01-01', time: '19:30' }, { runStart: null, runEnd: null }), null);
});

it('sends people to a stage with its own address, and to the venue otherwise', () => {
  const venue = { name: 'San Francisco Playhouse', city: 'San Francisco', googlePlaceId: 'x' };
  const there = placeOf(venue, { name: 'Creativity Theater', address: '221 4th Street' });
  assert.equal(
    directionsUrl(there),
    'https://www.google.com/maps/dir/?api=1&destination=Creativity+Theater%2C+221+4th+Street%2C+San+Francisco',
  );
  assert.equal(placeOf(venue, null), venue);
});
