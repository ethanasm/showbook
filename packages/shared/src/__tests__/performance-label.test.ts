import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatClockTime, formatPerformanceDay, performanceCount } from '../utils/performance-label';

test('a clock time reads as people say it', () => {
  const times = ['00:00', '01:05', '12:00', '13:00', '19:30:00', '', '25:00', null, undefined];
  assert.deepEqual(times.map(formatClockTime), ['12 AM', '1:05 AM', '12 PM', '1 PM', '7:30 PM', '', '', '', '']);
});

test('a day is the one at the venue, with the year only when it helps', () => {
  assert.equal(formatPerformanceDay('2027-02-20', '2027'), 'Sat, Feb 20');
  assert.equal(formatPerformanceDay('2028-01-01', '2027'), 'Sat, Jan 1, 2028');
});

test('one performance is not plural', () => {
  assert.deepEqual([1, 17].map(performanceCount), ['1 performance', '17 performances']);
});
