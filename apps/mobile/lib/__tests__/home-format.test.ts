import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildHomeSections,
  countOnDeck,
  countThisYear,
  daysAwayLabel,
  formatStatStrip,
  headlinerImageUrl,
  homeHeadliner,
  homeLayout,
  localYmd,
  longDateLabel,
  stubCountdown,
  type HomeRow,
} from '../home-format';

const TODAY = '2026-12-11';
const NOW = new Date(2026, 11, 11, 18).getTime();

function row(
  id: string,
  state: string,
  date: string | null,
  kind = 'concert',
  createdAt = '2026-01-01T00:00:00.000Z',
): HomeRow {
  return { id, state, date, kind, createdAt };
}

const ids = (rows: HomeRow[]) => rows.map((r) => r.id);

describe('buildHomeSections', () => {
  const rows = [
    row('u3', 'ticketed', '2027-03-01'),
    row('u1', 'ticketed', '2027-01-10', 'comedy'),
    row('u2', 'watching', '2027-02-01'),
    row('u4', 'watching', '2027-04-01'),
    row('u5', 'ticketed', '2027-05-01'),
    row('p1', 'past', '2026-11-01'),
    row('p2', 'past', '2026-10-01', 'comedy'),
    row('p3', 'past', '2026-09-01'),
    row('p4', 'past', '2026-08-01'),
    row('w1', 'watching', null, 'concert', '2026-05-01T00:00:00.000Z'),
    row('w2', 'watching', null, 'concert', '2026-07-01T00:00:00.000Z'),
    row('pnull', 'past', null),
  ];

  it('promotes the first dated upcoming show to Next up, then the next three', () => {
    const s = buildHomeSections(rows, 'all', NOW);
    assert.equal(s.hero?.id, 'u1');
    assert.equal(s.heroIsToday, false);
    assert.deepEqual(ids(s.upcoming), ['u2', 'u3', 'u4']);
    assert.equal(s.upcomingTotal, 5);
  });

  it('lists the last three past shows, newest first, skipping undated ones', () => {
    const s = buildHomeSections(rows, 'all', NOW);
    assert.deepEqual(ids(s.recent), ['p1', 'p2', 'p3']);
    assert.equal(s.pastTotal, 4);
  });

  it('keeps the wishlist to undated watching shows, newest first', () => {
    const s = buildHomeSections(rows, 'all', NOW);
    assert.deepEqual(ids(s.wishlist), ['w2', 'w1']);
    assert.equal(s.total, rows.length);
    assert.equal(s.isFiltered, false);
  });

  it("makes today's ticketed show Next up (Tonight) and keeps it out of Upcoming", () => {
    const tonight = row('t', 'ticketed', TODAY);
    const watchingToday = row('wt', 'watching', TODAY);
    const s = buildHomeSections([...rows, tonight, watchingToday], 'all', NOW);
    assert.equal(s.hero?.id, 't');
    assert.equal(s.heroIsToday, true);
    // A show saved for the same night stays visible too.
    assert.deepEqual(ids(s.upcoming), ['wt', 'u1', 'u2']);
    assert.equal(s.upcomingTotal, 7);
  });

  it("keeps tonight's show on top until 4 AM, even once it is marked Went", () => {
    const tonight = row('t', 'past', TODAY);
    const late = buildHomeSections([...rows, tonight], 'all', new Date(2026, 11, 12, 1).getTime());
    assert.equal(late.hero?.id, 't');
    assert.deepEqual(ids(late.recent), ['p1', 'p2', 'p3']);
    const morning = buildHomeSections([...rows, tonight], 'all', new Date(2026, 11, 12, 4).getTime());
    assert.equal(morning.hero?.id, 'u1');
    assert.deepEqual(ids(morning.recent), ['t', 'p1', 'p2']);
  });

  it('scopes every section to a kind but counts the whole logbook in total', () => {
    const s = buildHomeSections(rows, 'comedy', NOW);
    assert.equal(s.hero?.id, 'u1');
    assert.deepEqual(ids(s.upcoming), []);
    assert.deepEqual(ids(s.recent), ['p2']);
    assert.deepEqual(ids(s.wishlist), []);
    assert.equal(s.total, rows.length);
    assert.equal(s.isFiltered, true);
  });

  it('has no Next up when nothing is upcoming', () => {
    const s = buildHomeSections([row('p', 'past', '2026-01-01')], 'all', NOW);
    assert.equal(s.hero, null);
    assert.equal(s.heroIsToday, false);
    assert.equal(s.upcomingTotal, 0);
  });

  it('accepts Date createdAt values and keeps equal dates stable', () => {
    const a = { ...row('a', 'watching', null), createdAt: new Date('2026-02-01') };
    const b = { ...row('b', 'watching', null), createdAt: new Date('2026-03-01') };
    const c = row('c', 'ticketed', '2027-01-01');
    const d = row('d', 'ticketed', '2027-01-01');
    const e = row('e', 'past', '2026-01-01');
    const f = row('f', 'past', '2026-01-01');
    const s = buildHomeSections([a, b, c, d, e, f], 'all', NOW);
    assert.deepEqual(ids(s.wishlist), ['b', 'a']);
    assert.equal(s.hero?.id, 'c');
    assert.deepEqual(ids(s.upcoming), ['d']);
    assert.deepEqual(ids(s.recent), ['e', 'f']);
  });
});

describe('header counts', () => {
  const rows = [
    row('a', 'ticketed', TODAY),
    row('b', 'watching', '2027-01-01'),
    row('c', 'watching', null),
    row('d', 'ticketed', '2026-01-01'),
    row('e', 'past', '2026-03-01'),
    row('f', 'past', '2025-03-01'),
    row('g', 'past', null),
  ];

  it('counts dated upcoming shows from today on', () => {
    assert.equal(countOnDeck(rows, TODAY), 2);
  });

  it('counts past shows in the year', () => {
    assert.equal(countThisYear(rows, 2026), 1);
    assert.equal(countThisYear(rows, 2025), 1);
    assert.equal(countThisYear(rows, 2024), 0);
  });
});

describe('date text', () => {
  it('formats the local calendar day', () => {
    assert.equal(localYmd(new Date(2027, 0, 4, 23, 30)), '2027-01-04');
  });

  it('writes the long ticket date', () => {
    assert.equal(longDateLabel('2027-01-24'), 'Sunday, Jan 24');
    assert.equal(longDateLabel('2027-02-07T19:00:00Z'), 'Sunday, Feb 7');
    assert.equal(longDateLabel(null), null);
    assert.equal(longDateLabel('2027-02-30'), null);
    assert.equal(longDateLabel('soon'), null);
  });

  it('writes days away for rows', () => {
    assert.equal(daysAwayLabel(TODAY, TODAY), 'Today');
    assert.equal(daysAwayLabel('2026-12-12', TODAY), 'Tomorrow');
    assert.equal(daysAwayLabel('2027-02-08', TODAY), '59 days');
    assert.equal(daysAwayLabel('2026-12-10', TODAY), null);
    assert.equal(daysAwayLabel(null, TODAY), null);
    assert.equal(daysAwayLabel('2027-01-01', 'bad'), null);
  });

  it('counts whole days across a DST change', () => {
    assert.equal(daysAwayLabel('2027-03-20', '2027-03-10'), '10 days');
    assert.equal(daysAwayLabel('2027-11-10', '2027-10-31'), '10 days');
  });
});

describe('stubCountdown', () => {
  it('splits day counts', () => {
    assert.deepEqual(stubCountdown('in 45 days'), { figure: '45', caption: 'days to go' });
    assert.deepEqual(stubCountdown('in 1 day'), { figure: '1', caption: 'day to go' });
    assert.deepEqual(stubCountdown('tomorrow'), { figure: '1', caption: 'day to go' });
  });

  it('names today, tonight and TBD, with no time', () => {
    assert.deepEqual(stubCountdown('tonight'), { figure: 'Tonight', caption: '' });
    assert.deepEqual(stubCountdown('today'), { figure: 'Today', caption: '' });
    assert.deepEqual(stubCountdown('date TBD'), { figure: 'TBD', caption: 'date to be set' });
    assert.deepEqual(stubCountdown(''), { figure: 'TBD', caption: 'date to be set' });
  });

  it('shows any other label as it is', () => {
    assert.deepEqual(stubCountdown('3 days ago'), { figure: '3 days ago', caption: '' });
  });
});

describe('homeLayout', () => {
  it('maps each width class to a layout', () => {
    assert.equal(homeLayout('phone'), 'stack');
    assert.equal(homeLayout('medium'), 'twoUp');
    assert.equal(homeLayout('tablet'), 'split');
  });
});

describe('formatStatStrip', () => {
  it('joins the parts that are not zero', () => {
    assert.equal(formatStatStrip(3, 18), '3 on deck  ·  18 shows this year');
    assert.equal(formatStatStrip(0, 1), '1 show this year');
    assert.equal(formatStatStrip(2, 0), '2 on deck');
    assert.equal(formatStatStrip(0, 0), '');
  });
});

describe('homeHeadliner and headlinerImageUrl', () => {
  const sp = (name: string, role: string, sortOrder: number, imageUrl: string | null = null) => ({
    role,
    sortOrder,
    performer: { name, imageUrl },
  });

  it('prefers the production name', () => {
    assert.equal(homeHeadliner({ productionName: 'Hamilton', showPerformers: [sp('A', 'headliner', 0)] }), 'Hamilton');
  });

  it('takes the first-billed headliner, then the first performer', () => {
    const row = {
      showPerformers: [sp('Support', 'support', 0, 's.jpg'), sp('Second', 'headliner', 2), sp('First', 'headliner', 1, 'f.jpg')],
    };
    assert.equal(homeHeadliner(row), 'First');
    assert.equal(headlinerImageUrl(row), 'f.jpg');
    const supportOnly = { productionName: null, showPerformers: [sp('Opener', 'support', 0, 'o.jpg')] };
    assert.equal(homeHeadliner(supportOnly), 'Opener');
    assert.equal(headlinerImageUrl(supportOnly), 'o.jpg');
  });

  it('falls back when there is nobody billed', () => {
    assert.equal(homeHeadliner({ showPerformers: [] }), 'Untitled show');
    assert.equal(headlinerImageUrl({ showPerformers: [] }), null);
    assert.equal(headlinerImageUrl({ showPerformers: [sp('No photo', 'headliner', 0)] }), null);
  });
});

describe('a festival that has started but not finished', () => {
  const run = (id: string, state: string): HomeRow => ({
    ...row(id, state, '2026-12-10', 'festival'),
    endDate: '2026-12-12',
  });

  it('is on now when ticketed, and still listed when watched', () => {
    const sections = buildHomeSections([run('t', 'ticketed'), run('w', 'watching')], 'all', NOW);
    assert.equal(sections.hero?.id, 't');
    assert.equal(sections.heroIsToday, true);
    assert.deepEqual(ids(sections.upcoming), ['w']);
    assert.equal(countOnDeck([run('t', 'ticketed'), run('w', 'watching')], TODAY), 2);
  });

  it('is gone once its last day has passed', () => {
    const sections = buildHomeSections([run('t', 'ticketed')], 'all', new Date(2026, 11, 13, 18).getTime());
    assert.equal(sections.heroIsToday, false);
    assert.equal(countOnDeck([run('t', 'ticketed')], '2026-12-13'), 0);
  });

  it('reads "On now"', () => {
    assert.equal(daysAwayLabel('2026-12-10', TODAY, '2026-12-12'), 'On now');
    assert.equal(daysAwayLabel('2026-12-08', TODAY, '2026-12-10'), null);
  });
});
