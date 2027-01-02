import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { homeRowDate, homeRowDetail, homeSections, type HomeShow } from '../utils/home';
import type { ShowClock } from '../utils/show-night';

const at = (iso: string) => Date.parse(iso);
/** A night in Berkeley, eight hours behind UTC: doors 6:30, start 7, over at 4 AM. */
function clockFor(date: string, ends: string | null = null): ShowClock {
  const day = at(`${date}T08:00:00Z`);
  const plus = (hours: number) => new Date(day + hours * 3_600_000).toISOString();
  return {
    zone: 'PT', start: '19:00', doors: '18:30', ends,
    dayStartsAt: plus(0), doorsAt: plus(18.5), startsAt: plus(19), endsAt: ends ? plus(22) : null, overAt: plus(28),
  };
}
function show(id: string, state: HomeShow['state'], date: string | null, extra: Partial<HomeShow> = {}): HomeShow {
  return { id, state, kind: 'concert', date, clock: date ? clockFor(date) : null, createdAt: '2027-01-01T00:00:00Z', ...extra };
}
const NOON = at('2027-02-20T20:00:00Z');
const ids = (rows: readonly HomeShow[]) => rows.map((row) => row.id);
const look = (shows: HomeShow[], now = NOON) => {
  const { hero, heading } = homeSections(shows, now);
  return [hero?.show.id ?? null, heading, hero?.show.state ?? null];
};

describe('homeSections', () => {
  it('puts the next show on the ticket and the three after it in the list', () => {
    const home = homeSections(
      [
        show('later', 'ticketed', '2027-05-01'),
        show('b', 'watching', '2027-03-02'),
        show('a', 'ticketed', '2027-03-01'),
        show('d', 'ticketed', '2027-04-01'),
        show('c', 'ticketed', '2027-03-20'),
        ...[1, 2, 3, 4].map((day) => show(`p${day}`, 'past', `2026-12-0${day}`)),
      ],
      NOON,
    );
    assert.equal(home.hero?.show.id, 'a');
    assert.equal(home.heading, 'Next up');
    assert.deepEqual(ids(home.upcoming), ['b', 'c', 'd']);
    assert.deepEqual(ids(home.recent), ['p4', 'p3', 'p2']);
  });

  it("names the heading after where tonight's show has got to", () => {
    const tonight = show('t', 'ticketed', '2027-02-20', { clock: clockFor('2027-02-20', '22:00') });
    const shows = [tonight, show('n', 'ticketed', '2027-02-21')];
    assert.deepEqual(look(shows), ['t', 'Tonight', 'ticketed']);
    assert.deepEqual(look(shows, at('2027-02-21T04:00:00Z')), ['t', 'Tonight', 'ticketed']);
    assert.deepEqual(look(shows, at('2027-02-21T06:30:00Z')), ['t', 'After the show', 'ticketed']);
    // It stays tonight's past midnight, until 4 AM.
    assert.deepEqual(look(shows, at('2027-02-21T09:00:00Z')), ['t', 'After the show', 'ticketed']);
    assert.equal(look(shows, at('2027-02-21T12:30:00Z'))[0], 'n');
    const matinee = show('m', 'ticketed', '2027-02-20', {
      clock: { ...clockFor('2027-02-20'), start: '14:00', startsAt: '2027-02-20T22:00:00Z', doors: null, doorsAt: null },
    });
    assert.deepEqual(look([matinee]), ['m', 'Today', 'ticketed']);
  });

  it('gives the ticket to the show still to come when two are on the same date', () => {
    const ended = show('a', 'ticketed', '2027-02-20', { clock: { ...clockFor('2027-02-20', '11:00'), startsAt: '2027-02-20T17:00:00Z', endsAt: '2027-02-20T19:00:00Z' } });
    assert.equal(homeSections([ended, show('b', 'ticketed', '2027-02-20')], NOON).hero?.show.id, 'b');
    assert.equal(homeSections([show('w', 'past', '2027-02-20'), show('b', 'ticketed', '2027-02-20')], NOON).hero?.show.id, 'b');
  });

  it('takes two shows on one date in the order they start, whatever order they come in', () => {
    const early = show('early', 'ticketed', '2027-02-20', { clock: { ...clockFor('2027-02-20'), start: '14:00', startsAt: '2027-02-20T22:00:00Z', doors: null, doorsAt: null } });
    const late = show('late', 'ticketed', '2027-02-20');
    for (const shows of [[early, late], [late, early]]) {
      const at2 = (iso: string) => homeSections(shows, at(iso));
      assert.deepEqual([at2('2027-02-20T20:00:00Z').hero?.show.id, ids(at2('2027-02-20T20:00:00Z').upcoming)], ['early', ['late']]);
      assert.equal(at2('2027-02-20T23:00:00Z').hero?.show.id, 'early', 'an hour in');
      assert.deepEqual([at2('2027-02-21T01:30:00Z').hero?.show.id, ids(at2('2027-02-21T01:30:00Z').upcoming)], ['late', []], 'nobody said when the matinee ends');
      assert.equal(at2('2027-02-21T09:00:00Z').hero?.show.id, 'late', 'still the last one once both are done');
      const ended = shows.map((s) => ({ ...s, clock: { ...s.clock!, endsAt: new Date(Date.parse(String(s.clock!.startsAt)) + 2 * 3_600_000).toISOString() } }));
      assert.equal(homeSections(ended, at('2027-02-21T09:00:00Z')).hero?.show.id, 'late', 'with known ends too');
      assert.equal(homeSections(shows.map((s) => ({ ...s, state: 'past' as const })), at('2027-02-21T09:00:00Z')).hero?.show.id, 'late', 'and marked as attended');
      // The same a day ahead.
      assert.deepEqual([at2('2027-02-19T20:00:00Z').hero?.show.id, ids(at2('2027-02-19T20:00:00Z').upcoming)], ['early', ['late']]);
    }
  });

  it("goes by the venue's clock, wherever the phone is", () => {
    // 1:30 AM in Los Angeles; the New York night was over half an hour before.
    const day = at('2027-02-20T05:00:00Z');
    const iso = (hours: number) => new Date(day + hours * 3_600_000).toISOString();
    const newYork = show('ny', 'watching', '2027-02-20', { clock: { ...clockFor('2027-02-20'), zone: 'ET', dayStartsAt: iso(0), startsAt: iso(19), overAt: iso(28) } });
    assert.equal(look([newYork, show('next', 'ticketed', '2027-03-01')], at('2027-02-21T09:30:00Z'))[0], 'next');
    assert.equal(look([newYork], at('2027-02-21T08:30:00Z'))[0], 'ny');
  });

  it('keeps a postponed show with those that wait for a date', () => {
    const off = show('off', 'ticketed', '2027-02-22', { schedule: 'postponed' });
    for (const now of [NOON, at('2027-02-25T20:00:00Z')]) {
      const home = homeSections([off, show('next', 'ticketed', '2027-02-27')], now);
      assert.deepEqual([home.hero?.show.id, ids(home.upcoming), ids(home.undated)], ['next', [], ['off']]);
    }
    assert.equal(homeRowDate(off), null);
    assert.equal(homeRowDate({ ...off, schedule: null }), '2027-02-22');
  });

  it('puts postponed tickets ahead of newer watches, the newest ticket first', () => {
    const watched = [2, 3, 4].map((day) => show(`w${day}`, 'watching', null, { createdAt: `2027-01-0${day}T00:00:00Z` }));
    const off = show('off', 'ticketed', '2027-02-22', { schedule: 'postponed' });
    const newer = { ...off, id: 'newer', createdAt: '2027-01-01T12:00:00Z' };
    assert.deepEqual(ids(homeSections([...watched, off, newer], NOON).undated), ['newer', 'off', 'w4']);
  });

  it('calls a show past once its night is over, whatever the nightly job has done', () => {
    const home = homeSections([show('t', 'ticketed', '2027-02-18')], NOON);
    assert.equal(home.hero, null);
    assert.equal(home.heading, 'Next up');
    assert.deepEqual(home.recent.map((row) => [row.id, row.state]), [['t', 'past']]);
  });

  it('keeps a festival that is on now', () => {
    const fest = show('f', 'ticketed', '2027-02-19', {
      kind: 'festival', endDate: '2027-02-21', clock: { ...clockFor('2027-02-19'), overAt: '2027-02-22T12:00:00Z' },
    });
    assert.deepEqual(look([show('n', 'ticketed', '2027-03-01'), fest]), ['f', 'Tonight', 'ticketed']);
  });

  it("puts tonight's concert over a running festival marked as attended", () => {
    const fest = show('f', 'past', '2027-02-19', {
      kind: 'festival', endDate: '2027-02-21', clock: { ...clockFor('2027-02-19'), overAt: '2027-02-22T12:00:00Z' },
    });
    const concert = show('c', 'ticketed', '2027-02-20');
    assert.deepEqual(look([fest, concert]), ['c', 'Tonight', 'ticketed']);
    // After midnight it is still that concert's night, attended or not.
    assert.equal(look([fest, { ...concert, state: 'past' }], at('2027-02-21T09:00:00Z'))[0], 'c');
  });

  it('gives the ticket to the next show once tonight was missed or sold', () => {
    for (const attendance of ['missed', 'sold'] as const) {
      const shows = [show('t', 'past', '2027-02-20', { attendance }), show('n', 'ticketed', '2027-03-01')];
      assert.deepEqual(look(shows), ['n', 'Next up', 'ticketed']);
      assert.deepEqual(ids(homeSections(shows, NOON).recent), ['t']);
    }
  });

  it('leaves cancelled shows out, and drops a watched show whose date passed', () => {
    const home = homeSections(
      [
        show('c1', 'ticketed', '2027-03-01', { ticketStatus: 'cancelled' }),
        show('c2', 'ticketed', '2027-03-02', { schedule: 'cancelled' }),
        show('c3', 'past', '2027-01-02', { ticketStatus: 'cancelled' }),
        show('gone', 'watching', '2027-02-10'),
      ],
      NOON,
    );
    assert.deepEqual([home.hero, home.upcoming, home.recent, home.undated], [null, [], [], []]);
  });

  it('lists the newest watched shows that have no date', () => {
    const home = homeSections(
      [1, 2, 3, 4].map((day) => show(`u${day}`, 'watching', null, { createdAt: `2027-01-0${day}T00:00:00Z` })),
      NOON,
    );
    assert.equal(home.hero, null);
    assert.deepEqual(ids(home.undated), ['u4', 'u3', 'u2']);
  });
});

it('homeRowDetail leaves out what is not known', () => {
  const venue = { name: 'The Fillmore', city: 'San Francisco' };
  assert.equal(homeRowDetail({ venue, clock: clockFor('2027-02-20') }), 'The Fillmore · San Francisco · 7 PM PT');
  assert.equal(homeRowDetail({ venue, clock: clockFor('2027-02-20'), schedule: 'postponed' }), 'Postponed · The Fillmore · San Francisco');
  assert.equal(homeRowDetail({ venue, clock: null }), 'The Fillmore · San Francisco');
  assert.equal(homeRowDetail({ venue: { name: 'The Fillmore' } }), 'The Fillmore');
  assert.equal(homeRowDetail({ venue, place: { name: 'Creativity Theater', address: '221 4th Street' }, clock: null }), 'Creativity Theater · San Francisco');
});
