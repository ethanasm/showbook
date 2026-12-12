import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DATE_TILE_SIZE,
  dateTileMaxFontScale,
  dateTileParts,
  isReadableTileDate,
} from '../date-tile';

describe('dateTileParts', () => {
  it('splits an ISO date into a short month and an unpadded day', () => {
    assert.deepEqual(dateTileParts('2027-01-24'), {
      top: 'Jan',
      bottom: '24',
      accessibilityLabel: 'Jan 24',
    });
    assert.deepEqual(dateTileParts('2027-02-07T19:00:00.000Z'), {
      top: 'Feb',
      bottom: '7',
      accessibilityLabel: 'Feb 7',
    });
  });

  it('renders TBD over ? when tbd is set, even with a date', () => {
    assert.deepEqual(dateTileParts('2027-01-24', true), {
      top: 'TBD',
      bottom: '?',
      accessibilityLabel: 'Date to be announced',
    });
  });

  it('falls back to TBD for a missing or malformed date', () => {
    const tbd = { top: 'TBD', bottom: '?', accessibilityLabel: 'Date to be announced' };
    assert.deepEqual(dateTileParts(null), tbd);
    assert.deepEqual(dateTileParts(undefined), tbd);
    assert.deepEqual(dateTileParts('next spring'), tbd);
    assert.deepEqual(dateTileParts('2027-13-01'), tbd);
    assert.deepEqual(dateTileParts('2027-00-01'), tbd);
  });

  it('falls back to TBD for a day that does not exist in its month', () => {
    const tbd = { top: 'TBD', bottom: '?', accessibilityLabel: 'Date to be announced' };
    assert.deepEqual(dateTileParts('2027-01-00'), tbd);
    assert.deepEqual(dateTileParts('2027-01-32'), tbd);
    assert.deepEqual(dateTileParts('2027-02-30'), tbd);
    assert.deepEqual(dateTileParts('2027-02-29'), tbd);
    assert.deepEqual(dateTileParts('2027-04-31'), tbd);
  });

  it('accepts the last day of each month, leap days included', () => {
    assert.equal(dateTileParts('2028-02-29').bottom, '29');
    assert.equal(dateTileParts('2027-01-31').bottom, '31');
    assert.equal(dateTileParts('2027-04-30').accessibilityLabel, 'Apr 30');
    assert.equal(dateTileParts('2027-12-31').top, 'Dec');
  });
});

describe('dateTileParts with a full timestamp', () => {
  it('reads the date as written, with no time-zone conversion', () => {
    // In Los Angeles this instant is Feb 6, 19:00; the tile still says Feb 7,
    // like the web DateTile. Callers pass a calendar date.
    const before = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      assert.equal(new Date('2027-02-07T03:00:00.000Z').getDate(), 6);
      assert.equal(dateTileParts('2027-02-07T03:00:00.000Z').accessibilityLabel, 'Feb 7');
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});

describe('dateTileMaxFontScale', () => {
  it('is the largest scale at which the lines fit the side, to 0.01', () => {
    // md: 18 + 25 = 43pt of lines in 60pt; sm: 18 + 23 = 41pt in 44pt.
    assert.equal(dateTileMaxFontScale(DATE_TILE_SIZE.md, [18, 25]), 1.39);
    assert.equal(dateTileMaxFontScale(DATE_TILE_SIZE.sm, [18, 23]), 1.07);
  });

  it('never goes below 1', () => {
    assert.equal(dateTileMaxFontScale(30, [18, 25]), 1);
  });

  it('falls back to 1 for no lines or an unreadable side', () => {
    assert.equal(dateTileMaxFontScale(60, []), 1);
    assert.equal(dateTileMaxFontScale(60, [Number.NaN, -3]), 1);
    assert.equal(dateTileMaxFontScale(0, [18]), 1);
    assert.equal(dateTileMaxFontScale(Number.NaN, [18]), 1);
  });
});

describe('isReadableTileDate', () => {
  it('is true for a date the tile shows', () => {
    assert.equal(isReadableTileDate('2027-02-07'), true);
    assert.equal(isReadableTileDate('2028-02-29'), true);
  });

  it('is false for anything the tile shows as TBD', () => {
    for (const date of [null, undefined, '', '2027-02-30', '2027-02-29', '2027-00-10', 'TBD']) {
      assert.equal(isReadableTileDate(date), false, String(date));
    }
  });
});
