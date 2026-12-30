/**
 * Pure-formatter tests for the live-countdown hook. The hook itself
 * (ticking, cleanup) is exercised under jsdom in
 * `apps/web/lib/__tests__/useLiveCountdown.test.tsx`.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatCountdown } from '../hooks/useLiveCountdown';

const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 5, day, hour, minute).getTime();

describe('formatCountdown', () => {
  it('returns "date TBD" for unparseable input', () => {
    assert.equal(formatCountdown('not-a-date', 0), 'date TBD');
  });

  it('counts calendar days, whatever the hour', () => {
    assert.equal(formatCountdown('2026-06-11', at(6, 0)), 'in 5 days');
    assert.equal(formatCountdown('2026-06-11', at(6, 23, 59)), 'in 5 days');
    assert.equal(formatCountdown('2026-06-11', at(10, 23, 59)), 'tomorrow');
  });

  it('says today, then tonight from 5 PM until 4 AM, never an hour', () => {
    assert.equal(formatCountdown('2026-06-11', at(11, 0, 30)), 'tonight');
    assert.equal(formatCountdown('2026-06-11', at(11, 9)), 'today');
    assert.equal(formatCountdown('2026-06-11', at(11, 16, 59)), 'today');
    assert.equal(formatCountdown('2026-06-11', at(11, 17)), 'tonight');
    assert.equal(formatCountdown('2026-06-11', at(12, 3, 59)), 'tonight');
  });
});
