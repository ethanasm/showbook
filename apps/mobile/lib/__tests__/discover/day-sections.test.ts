/**
 * Pure-helper tests for the Datebook Discover feed: day sections, the day
 * strip, and announcement row / sheet text. The screen wiring is covered by
 * `web-tests/discover-datebook.spec.ts`.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  addDays,
  addFormDate,
  announcementDayKey,
  dayStripDays,
  firstIndexOnOrAfter,
  formatDayHeading,
  formatShortDay,
  groupByDay,
  isRunItem,
  localIsoDay,
  rowFactsLine,
  rowStatusLine,
  runRangeLabel,
  sectionKeyOnOrAfter,
  sheetDateLine,
  sheetSubtitle,
  type RowTextInput,
} from '../../discover/day-sections';

const TODAY = '2026-12-11'; // a Friday

function row(over: Partial<RowTextInput> & { id?: string } = {}): RowTextInput & { id: string } {
  return {
    id: 'x',
    showDate: TODAY,
    onSaleStatus: 'on_sale',
    kind: 'concert',
    ...over,
  };
}

describe('dates', () => {
  it('localIsoDay pads month and day', () => {
    assert.equal(localIsoDay(new Date(2027, 0, 5, 9)), '2027-01-05');
  });

  it('addDays crosses month and year ends, and passes bad input through', () => {
    assert.equal(addDays('2026-12-30', 3), '2027-01-02');
    assert.equal(addDays('2027-03-01', -1), '2027-02-28');
    assert.equal(addDays('nope', 2), 'nope');
  });

  it('formatDayHeading names the weekday and month', () => {
    assert.equal(formatDayHeading(TODAY), 'Friday, December 11');
    assert.equal(formatDayHeading('2027-01-03T00:00:00Z'), 'Sunday, January 3');
    assert.equal(formatDayHeading(''), 'Date to be announced');
  });

  it('formatShortDay', () => {
    assert.equal(formatShortDay('2026-05-28'), 'May 28');
    assert.equal(formatShortDay(null), '');
    assert.equal(formatShortDay(undefined), '');
  });
});

describe('announcementDayKey', () => {
  it('files a single night under its date', () => {
    assert.equal(announcementDayKey({ showDate: '2026-12-14' }, TODAY), '2026-12-14');
  });

  it('files a run already under way under today', () => {
    assert.equal(
      announcementDayKey(
        { showDate: '2026-12-01', runStartDate: '2026-12-01', runEndDate: '2026-12-20' },
        TODAY,
      ),
      TODAY,
    );
  });

  it('keeps a finished past run (and a past single night) on its own date', () => {
    assert.equal(
      announcementDayKey(
        { showDate: '2026-12-01', runStartDate: '2026-12-01', runEndDate: '2026-12-05' },
        TODAY,
      ),
      '2026-12-01',
    );
    assert.equal(announcementDayKey({ showDate: '2026-12-01' }, TODAY), '2026-12-01');
  });

  it('files an unreadable date under the empty key', () => {
    assert.equal(announcementDayKey({ showDate: 'tbd' }, TODAY), '');
  });
});

describe('addFormDate', () => {
  it('guesses no night of a run that names none', () => {
    const run = { showDate: '2026-12-01', runStartDate: '2026-12-01', runEndDate: '2026-12-20' };
    assert.equal(addFormDate({ ...run, performanceDates: null }, TODAY), '');
    assert.equal(addFormDate({ ...run, performanceDates: ['2026-12-16'] }, TODAY), TODAY);
    assert.equal(addFormDate({ showDate: '2026-12-14' }, TODAY), '2026-12-14');
  });
});

describe('groupByDay', () => {
  it('returns [] for no rows', () => {
    assert.deepEqual(groupByDay([], TODAY), []);
  });

  it('sorts sections by date, keeps feed order within a day, puts undated last', () => {
    const items = [
      row({ id: 'b', showDate: '2026-12-13' }),
      row({ id: 'u', showDate: '' }),
      row({ id: 'a1', showDate: TODAY }),
      row({ id: 'c', showDate: '2026-12-12' }),
      row({ id: 'a2', showDate: TODAY }),
      row({ id: 'u2', showDate: 'x' }),
    ];
    const sections = groupByDay(items, TODAY);
    assert.deepEqual(
      sections.map((s) => [s.key, s.items.map((i) => i.id)]),
      [
        [TODAY, ['a1', 'a2']],
        ['2026-12-12', ['c']],
        ['2026-12-13', ['b']],
        ['', ['u', 'u2']],
      ],
    );
    assert.equal(sections[0]!.heading, 'Friday, December 11');
    assert.equal(sections[3]!.heading, 'Date to be announced');
  });
});

describe('jumping', () => {
  const items = [
    row({ id: 'late', showDate: '2026-12-16' }),
    row({ id: 'now', showDate: TODAY }),
    row({ id: 'tbd', showDate: '' }),
  ];

  it('firstIndexOnOrAfter counts in date order', () => {
    assert.equal(firstIndexOnOrAfter(items, TODAY, TODAY), 0);
    assert.equal(firstIndexOnOrAfter(items, '2026-12-12', TODAY), 1);
    assert.equal(firstIndexOnOrAfter(items, '2026-12-17', TODAY), -1);
  });

  it('sectionKeyOnOrAfter skips the undated key', () => {
    assert.equal(sectionKeyOnOrAfter([TODAY, '2026-12-16', ''], '2026-12-13'), '2026-12-16');
    assert.equal(sectionKeyOnOrAfter(['', '2026-12-16'], '2026-12-17'), null);
  });

  it('dayStripDays labels Today then short weekdays and disables days past the feed', () => {
    const days = dayStripDays(TODAY, [TODAY, '2026-12-14']);
    assert.equal(days.length, 7);
    assert.deepEqual(
      days.map((d) => [d.top, d.day, d.disabled]),
      [
        ['Today', '11', false],
        ['Sat', '12', false],
        ['Sun', '13', false],
        ['Mon', '14', false],
        ['Tue', '15', true],
        ['Wed', '16', true],
        ['Thu', '17', true],
      ],
    );
    assert.equal(days[0]!.accessibilityLabel, 'Today, Friday, December 11');
    assert.equal(days[1]!.accessibilityLabel, 'Saturday, December 12');
    assert.equal(dayStripDays(TODAY, [], 3).length, 3);
  });

  it('dayStripDays tolerates an unreadable today', () => {
    const [first] = dayStripDays('bad', [], 1);
    assert.equal(first!.day, '?');
    assert.equal(first!.disabled, true);
  });
});

describe('row text', () => {
  it('isRunItem needs distinct start and end', () => {
    assert.equal(isRunItem({ showDate: TODAY }), false);
    assert.equal(isRunItem({ showDate: TODAY, runStartDate: TODAY, runEndDate: TODAY }), false);
    assert.equal(
      isRunItem({ showDate: TODAY, runStartDate: TODAY, runEndDate: '2026-12-15' }),
      true,
    );
  });

  it('a run shows its date count and last night', () => {
    const run = row({
      runStartDate: '2026-12-12',
      runEndDate: '2026-12-15',
      performanceDates: ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15'],
    });
    assert.deepEqual(rowStatusLine(run), {
      status: 'On sale',
      tone: 'positive',
      detail: '4 dates to Dec 15',
    });
    assert.equal(
      rowStatusLine({ ...run, performanceDates: null }).detail,
      'to Dec 15',
    );
    assert.equal(runRangeLabel(run), 'Dec 12 – Dec 15');
    assert.equal(runRangeLabel({ showDate: '2026-12-12', runEndDate: '2026-12-15' }), 'Dec 12 – Dec 15');
  });

  it('a run read from the venue counts performances, not days', () => {
    const run = row({
      runStartDate: '2026-12-12',
      runEndDate: '2026-12-15',
      performanceDates: ['2026-12-12', '2026-12-15'],
      listing: { performances: 3, room: 'Main Stage' },
    });
    assert.equal(rowStatusLine(run).detail, '3 performances to Dec 15');
    assert.match(sheetDateLine(run), /Dec 12 – Dec 15, 3 performances$/);
  });

  it('a Discover row says how it is selling, its kind and a run\'s dates', () => {
    const line = (over: Partial<RowTextInput>) => {
      const { status, facts } = rowFactsLine(row(over), TODAY);
      return `${status} · ${facts}`;
    };
    assert.equal(line({}), 'On sale · Concert');
    const run = { kind: 'comedy', runStartDate: '2026-12-12', runEndDate: '2026-12-15', performanceDates: ['2026-12-12', '2026-12-15'] };
    assert.equal(line(run), 'On sale · Comedy · 2 dates');
    assert.equal(line({ ...run, listing: { performances: 3, room: null } }), 'On sale · Comedy · 3 performances');
    assert.equal(line({ ...run, performanceDates: null }), 'On sale · Comedy');
    // A sale date shows only while it is still to come.
    assert.equal(line({ onSaleStatus: 'announced', onSaleDate: new Date(2026, 11, 11, 10).toISOString() }), 'On sale today · Concert');
    const announced = { onSaleStatus: 'announced' as const };
    assert.equal(line({ ...announced, onSaleDate: '2027-01-05T18:00:00Z' }), 'On sale Jan 5 · Concert');
    assert.equal(line({ ...announced, onSaleDate: '2026-12-01T18:00:00Z' }), 'Announced · Concert');
    assert.equal(line({ onSaleStatus: 'presale', onSaleDate: new Date(2026, 11, 20, 10) }), 'Presale, on sale Dec 20 · Concert');
    assert.equal(line({ onSaleDate: '2026-12-20' }), 'On sale · Concert');
  });

  it('support acts follow the status word', () => {
    assert.equal(
      rowStatusLine(row({ support: ['Eliana Glass', 'Hand Habits'] })).detail,
      'with Eliana Glass, Hand Habits',
    );
  });

  it('presale and announced rows show a future on-sale date', () => {
    assert.deepEqual(rowStatusLine(row({ onSaleStatus: 'presale', onSaleDate: '2026-12-14' })), {
      status: 'Presale',
      tone: 'accent',
      detail: 'on sale Dec 14',
    });
    assert.equal(
      rowStatusLine(row({ onSaleStatus: 'announced', onSaleDate: new Date(2026, 11, 20) })).detail,
      'on sale Dec 20',
    );
    assert.equal(
      rowStatusLine(row({ onSaleStatus: 'announced', onSaleDate: new Date('nope') })).detail,
      '',
    );
    assert.equal(rowStatusLine(row({ onSaleStatus: 'announced', onSaleDate: null })).detail, '');
  });

  it('maps each status to its tone', () => {
    assert.equal(rowStatusLine(row({ onSaleStatus: 'sold_out' })).tone, 'muted');
    assert.equal(rowStatusLine(row({ onSaleStatus: 'cancelled' })).tone, 'danger');
    assert.equal(rowStatusLine(row({ onSaleStatus: 'cancelled' })).status, 'Cancelled');
    assert.equal(rowStatusLine(row({ onSaleStatus: 'on_sale' })).detail, '');
  });

  it('falls back for an unknown status', () => {
    const odd = row({ onSaleStatus: 'mystery' as RowTextInput['onSaleStatus'] });
    assert.deepEqual(rowStatusLine(odd), { status: 'Announced', tone: 'muted', detail: '' });
  });
});

describe('sheet text', () => {
  it('sheetSubtitle names the kind and place', () => {
    assert.equal(sheetSubtitle('concert', 'Echoplex', 'Los Angeles'), 'Concert at Echoplex, Los Angeles');
    assert.equal(sheetSubtitle('theatre', 'Warehouse Nine', ''), 'Theatre at Warehouse Nine');
    assert.equal(sheetSubtitle('unknown', '', null), 'Show');
  });

  it('sheetDateLine covers on sale, presale, sold out, runs and bad dates', () => {
    assert.equal(
      sheetDateLine(row({ onSaleDate: '2026-11-30' })),
      'Fri, Dec 11, on sale since Nov 30',
    );
    assert.equal(
      sheetDateLine(row({ onSaleStatus: 'presale', onSaleDate: '2026-12-14' })),
      'Fri, Dec 11, on sale Dec 14',
    );
    assert.equal(
      sheetDateLine(row({ onSaleStatus: 'sold_out', onSaleDate: '2026-11-30' })),
      'Fri, Dec 11',
    );
    assert.equal(sheetDateLine(row({ onSaleDate: null })), 'Fri, Dec 11');
    assert.equal(sheetDateLine(row({ showDate: '' })), 'Date to be announced');
    assert.equal(
      sheetDateLine(
        row({
          runStartDate: '2026-12-12',
          runEndDate: '2026-12-15',
          performanceDates: ['2026-12-12', '2026-12-15'],
        }),
      ),
      'Dec 12 – Dec 15, 2 dates',
    );
    assert.equal(
      sheetDateLine(row({ runStartDate: '2026-12-12', runEndDate: '2026-12-15' })),
      'Dec 12 – Dec 15',
    );
  });
});
