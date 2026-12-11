import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { dateTileParts } from '../date-tile';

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
