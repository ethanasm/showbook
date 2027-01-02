import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTimelineSections,
  dayHeading,
  daysUntil,
  localDay,
  localISO,
  relativeWhen,
  rowStatus,
  runDays,
  shortDayLabel,
  showsByMonth,
  showsSummary,
} from '../shows-timeline';

const TODAY = new Date(2026, 11, 11, 15, 30); // Fri Dec 11 2026, mid-afternoon

describe('localDay / localISO', () => {
  it('round-trips a calendar date in local time', () => {
    assert.equal(localISO(localDay('2026-02-07')), '2026-02-07');
    assert.equal(localISO(localDay('2026-02-07T22:00:00.000Z')), '2026-02-07');
    assert.equal(localISO(TODAY), '2026-12-11');
  });
});

describe('daysUntil', () => {
  it('counts whole calendar days from today', () => {
    assert.equal(daysUntil('2026-12-11', TODAY), 0);
    assert.equal(daysUntil('2026-12-12', TODAY), 1);
    assert.equal(daysUntil('2026-12-01', TODAY), -10);
    assert.equal(daysUntil('2027-01-24', TODAY), 44);
  });
});

describe('relativeWhen', () => {
  it('is null without a date', () => {
    assert.equal(relativeWhen(null, TODAY), null);
    assert.equal(relativeWhen(undefined, TODAY), null);
    assert.equal(relativeWhen('', TODAY), null);
  });

  it('names today, tomorrow and yesterday', () => {
    assert.equal(relativeWhen('2026-12-11', TODAY), 'today');
    assert.equal(relativeWhen('2026-12-12', TODAY), 'tomorrow');
    assert.equal(relativeWhen('2026-12-10', TODAY), 'yesterday');
  });

  it('counts days, then months, then years ahead', () => {
    assert.equal(relativeWhen('2027-01-24', TODAY), 'in 44 days');
    assert.equal(relativeWhen('2027-05-11', TODAY), 'in 5 months');
    assert.equal(relativeWhen('2027-12-11', TODAY), 'in 1 year');
    assert.equal(relativeWhen('2029-12-11', TODAY), 'in 3 years');
  });

  it('counts days, weeks, months, then years ago', () => {
    assert.equal(relativeWhen('2026-12-01', TODAY), '10 days ago');
    assert.equal(relativeWhen('2026-10-30', TODAY), '6 weeks ago');
    assert.equal(relativeWhen('2026-11-27', TODAY), '2 weeks ago');
    assert.equal(relativeWhen('2026-08-16', TODAY), '4 months ago');
    assert.equal(relativeWhen('2025-12-01', TODAY), '1 year ago');
    assert.equal(relativeWhen('2023-12-01', TODAY), '3 years ago');
  });

  it('reads one month and one week in the singular', () => {
    assert.equal(relativeWhen('2026-11-03', TODAY), '5 weeks ago');
    assert.equal(relativeWhen('2026-12-01', new Date(2026, 11, 15)), '2 weeks ago');
    assert.equal(relativeWhen('2026-11-30', new Date(2026, 11, 11)), '11 days ago');
    assert.equal(relativeWhen('2026-10-01', new Date(2026, 11, 11)), '2 months ago');
  });
});

describe('runDays', () => {
  it('is the inclusive length of a multi-day run', () => {
    assert.equal(runDays('2026-08-07', '2026-08-09'), 3);
  });
  it('is null for a single day or a missing end', () => {
    assert.equal(runDays('2026-08-07', null), null);
    assert.equal(runDays('2026-08-07', '2026-08-07'), null);
    assert.equal(runDays(null, '2026-08-09'), null);
  });
});

describe('rowStatus', () => {
  it('ticketed is positive, watching and past are muted', () => {
    assert.deepEqual(rowStatus('ticketed', '2027-01-24', TODAY), {
      label: 'Have tickets',
      tone: 'positive',
      detail: 'in 44 days',
    });
    assert.deepEqual(rowStatus('watching', null, TODAY), {
      label: 'Watching',
      tone: 'muted',
      detail: '',
    });
    assert.deepEqual(rowStatus('past', '2026-10-30', TODAY), {
      label: 'Attended',
      tone: 'muted',
      detail: '6 weeks ago',
    });
  });
});

describe('buildTimelineSections', () => {
  const row = (id: string, date: string | null) => ({ id, date });

  it('groups by month: upcoming soonest first, then past newest first, then no date', () => {
    const sections = buildTimelineSections(
      [
        row('feb25', '2027-02-25'),
        row('tbd', null),
        row('jan24', '2027-01-24'),
        row('aug16', '2026-08-16'),
        row('feb7', '2027-02-07'),
        row('oct28', '2026-10-28'),
        row('aug7', '2026-08-07'),
        row('today', '2026-12-11'),
      ],
      '2026-12-11',
    );
    assert.deepEqual(
      sections.map((s) => [s.key, s.label, s.rows.map((r) => r.id)]),
      [
        ['2026-12', 'December 2026', ['today']],
        ['2027-01', 'January 2027', ['jan24']],
        ['2027-02', 'February 2027', ['feb7', 'feb25']],
        ['2026-10', 'October 2026', ['oct28']],
        ['2026-08', 'August 2026', ['aug16', 'aug7']],
        ['tbd', 'No date yet', ['tbd']],
      ],
    );
  });

  it('files an unreadable date under no date', () => {
    const sections = buildTimelineSections([row('bad', 'soon'), row('none', null)], '2026-12-11');
    assert.deepEqual(sections, [{ key: 'tbd', label: 'No date yet', rows: [row('bad', 'soon'), row('none', null)] }]);
  });

  it('is empty for no rows and defaults today to the clock', () => {
    assert.deepEqual(buildTimelineSections([]), []);
    assert.equal(buildTimelineSections([row('x', '1999-01-01')])[0]!.key, '1999-01');
  });
});

describe('showsSummary', () => {
  it('upcoming counts ticketed and watching', () => {
    assert.equal(
      showsSummary(
        [
          { state: 'ticketed', date: '2027-01-01' },
          { state: 'watching', date: null },
          { state: 'watching', date: '2027-02-01' },
          { state: 'past', date: '2020-01-01' },
        ],
        'upcoming',
      ),
      '3 upcoming: 1 with tickets, 2 watching',
    );
    assert.equal(showsSummary([{ state: 'past', date: '2020-01-01' }], 'upcoming'), 'Nothing upcoming');
  });

  it('past counts shows since the earliest year', () => {
    assert.equal(
      showsSummary(
        [
          { state: 'past', date: '2021-03-01' },
          { state: 'past', date: '2019-05-01' },
          { state: 'ticketed', date: '2027-01-01' },
        ],
        'past',
      ),
      '2 shows since 2019',
    );
    assert.equal(showsSummary([{ state: 'past', date: null }], 'past'), '1 show');
    assert.equal(showsSummary([], 'past'), 'No past shows yet');
  });
});

describe('showsByMonth', () => {
  const rows = [
    { date: '2026-01-04' },
    { date: '2026-01-20' },
    { date: '2025-01-09' },
    { date: '2026-07-01' },
    { date: null },
    { date: 'bad' },
  ];

  it('counts one year by month', () => {
    const series = showsByMonth(rows, 2026);
    assert.equal(series.length, 12);
    assert.deepEqual(series[0], { month: 0, initial: 'J', count: 2 });
    assert.equal(series[6]!.count, 1);
    assert.equal(series[11]!.initial, 'D');
    assert.equal(series.reduce((n, m) => n + m.count, 0), 3);
  });

  it('counts every year by calendar month without a year', () => {
    const series = showsByMonth(rows, null);
    assert.equal(series[0]!.count, 3);
    assert.equal(series.reduce((n, m) => n + m.count, 0), 4);
  });
});

describe('dayHeading / shortDayLabel', () => {
  it('formats a selected day', () => {
    assert.equal(dayHeading('2027-02-07'), 'Sunday, Feb 7');
  });
  it('formats the sheet date, or says it is to be announced', () => {
    assert.equal(shortDayLabel('2027-02-07'), 'Sun Feb 7');
    assert.equal(shortDayLabel(null), 'Date to be announced');
    assert.equal(shortDayLabel('soon'), 'Date to be announced');
  });
});

describe('a festival that has started but not finished', () => {
  it('stays with the upcoming shows and reads "on now"', () => {
    assert.equal(relativeWhen('2026-12-10', TODAY, '2026-12-12'), 'on now');
    assert.equal(relativeWhen('2026-12-08', TODAY, '2026-12-10'), '3 days ago');
    const running = { id: 'run', date: '2026-12-10', endDate: '2026-12-12' };
    const over = { id: 'over', date: '2026-12-08', endDate: '2026-12-10' };
    const later = { id: 'later', date: '2026-12-20', endDate: null };
    const [december] = buildTimelineSections([over, later, running], '2026-12-11');
    assert.deepEqual(december?.rows.map((r) => r.id), ['run', 'later', 'over']);
  });
});
