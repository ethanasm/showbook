import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noticeWords, type NoticeFacts } from '../notice-words';

const FACTS: NoticeFacts = {
  kind: 'added_night', reasons: ['artist', 'venue'], act: 'North Coast', artists: [], venue: 'The Independent', city: 'San Francisco',
  room: null, dates: ['2027-04-10'], runStart: null, startsAt: new Date('2027-04-11T03:00:00Z'), timeZone: 'America/Los_Angeles',
  sameDay: false, sale: { kind: 'presale', name: 'Member presale', startsAt: '2027-03-03T18:00:00Z' },
  otherNight: { date: '2027-04-09', state: 'watching' }, today: '2027-03-02', madeOn: '2027-03-02',
};
const words = (more: Partial<NoticeFacts> = {}) => noticeWords({ ...FACTS, ...more });
const quiet = { sale: null, otherNight: null } as const;

test('an added night, as in the approved design', () => {
  assert.deepEqual(words(), {
    kicker: 'New date · Just now',
    title: 'North Coast added Saturday',
    text: null,
    where: 'Apr 10 · 8 PM PT · The Independent',
    note: { title: 'Member presale tomorrow', text: 'Mar 3 · 10 AM PT. Your Friday watch stays separate.' },
    why: 'One match · You follow the artist and venue.',
    action: 'See Saturday',
    email: {
      headline: 'A new night in San Francisco',
      text: 'North Coast added Saturday at The Independent. You follow both the artist and the venue.',
      lines: [{ label: 'Saturday, Apr 10', value: '8 PM PT' }, { label: 'Member presale', value: 'Mar 3 · 10 AM PT' }],
    },
  });
});

test('no time, no sale, several nights, far away', () => {
  const plain = words({ ...quiet, startsAt: null, reasons: ['artist'], madeOn: '2027-03-01' });
  assert.deepEqual([plain.kicker, plain.where, plain.note, plain.why], ['New date · Yesterday', 'Apr 10 · The Independent', null, 'You follow the artist.']);
  assert.deepEqual(plain.email.lines, [{ label: 'Saturday, Apr 10', value: '2027' }]);
  assert.equal(words({ sameDay: true }).title, 'North Coast added another Saturday show');
  assert.deepEqual(words({ sale: null, otherNight: { date: '2027-04-09', state: 'ticketed' } }).note, {
    title: 'Your other night is unchanged', text: 'Your Friday ticket stays separate.',
  });
  const many = words({ ...quiet, dates: ['2027-04-10', '2027-04-11', '2027-04-12'], madeOn: '2027-02-20' });
  assert.deepEqual([many.kicker, many.title, many.where, many.action], [
    'New dates · Feb 20', 'North Coast added 3 nights', 'Apr 10, Apr 11 and Apr 12 · The Independent', 'See the new dates',
  ]);
  assert.match(words({ ...quiet, dates: ['1', '2', '3', '4', '5'].map((d) => `2027-04-1${d}`) }).where, /^Apr 11 – Apr 15/);
  // A weekday says nothing about a night next year.
  assert.equal(words({ ...quiet, dates: ['2028-04-10'] }).title, 'North Coast added Apr 10');
  assert.equal(words({ sale: { kind: 'public', name: null, startsAt: '2027-03-02T18:00:00Z' } }).note!.title, 'General sale today');
  assert.match(words({ sale: { kind: 'public', name: null, startsAt: '2027-03-09T18:00:00Z' } }).note!.title, /^General sale on /);
});

test('a longer run, a support act, a festival and a new show', () => {
  const run = words({ ...quiet, kind: 'extension', act: 'Come From Away', reasons: ['venue'], dates: ['2027-04-10', '2027-04-25'], runStart: '2027-02-12', startsAt: null, room: 'Main Stage' });
  assert.deepEqual([run.kicker, run.title, run.text, run.where, run.action], [
    'New in San Francisco', 'Come From Away extended', 'The Independent added performances through April 25.',
    'Feb 12 – Apr 25, 2027 · Main Stage · San Francisco', 'Check new dates',
  ]);
  const support = words({ ...quiet, kind: 'support', act: 'Golden Hour', artists: ['North Coast'], reasons: ['artist'] });
  assert.deepEqual([support.title, support.text, support.where, support.why, support.action], [
    'North Coast joins Golden Hour', 'An artist you follow is opening at The Independent.',
    'Sat, Apr 10, 2027 · 8 PM PT · The Independent · San Francisco', null, 'See the lineup',
  ]);
  assert.equal(words({ kind: 'support', act: 'Golden Hour', artists: ['A', 'B'], reasons: ['seen'] }).text, 'Artists you have seen are opening at The Independent.');
  const festival = (artists: string[]) => words({ ...quiet, kind: 'festival', act: 'Bay Lights', artists, reasons: ['artist'] });
  assert.equal(festival(['A']).title, 'A at Bay Lights');
  assert.equal(festival(['A', 'B']).title, 'Two favorites at Bay Lights');
  assert.equal(festival(['A', 'B']).text, 'A and B are both on the lineup.');
  assert.equal(festival(['A', 'B', 'C', 'D', 'E']).text, 'A, B, C and 2 more are on the lineup.');
  const show = words({ ...quiet, kind: 'new_show', city: null, reasons: ['seen', 'venue'] });
  assert.deepEqual([show.kicker, show.title, show.why, show.action], [
    'New for you', 'North Coast at The Independent', 'You follow the venue and have seen the artist.', 'See the show',
  ]);
  assert.equal(words({ ...quiet, kind: 'new_show', dates: ['2027-04-10', '2027-04-11'], reasons: ['seen'] }).why, 'You’ve seen this artist before.');
  assert.match(show.email.text, /You follow the venue and have seen the artist\.$/);
});
