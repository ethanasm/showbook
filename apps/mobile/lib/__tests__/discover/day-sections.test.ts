/**
 * The day an announcement files under, and the text of its sheet and of its
 * rows on the artist and venue screens.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  addFormDate,
  announcementDayKey,
  formatShortDay,
  isRunItem,
  localIsoDay,
  rowStatusLine,
  runRangeLabel,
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
    // 5 PM at a venue in Los Angeles, wherever the phone is.
    const evening = { onSaleStatus: 'announced', onSaleDate: new Date('2026-12-21T01:00:00Z') } as const;
    assert.equal(rowStatusLine(row({ ...evening, timeZone: 'America/Los_Angeles' })).detail, 'on sale Dec 20');
    assert.equal(rowStatusLine(row({ ...evening, timeZone: 'Europe/London' })).detail, 'on sale Dec 21');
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
