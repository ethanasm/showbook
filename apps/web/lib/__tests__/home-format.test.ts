import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  groupMonthLabels,
  recentMonthLabel,
  stubCountdown,
} from '../home-format';

describe('stubCountdown', () => {
  it('splits "in N days" into the figure and "days to go"', () => {
    assert.deepEqual(stubCountdown('in 45 days'), { figure: '45', caption: 'days to go' });
  });
  it('says "day to go" for one day', () => {
    assert.deepEqual(stubCountdown('in 1 day'), { figure: '1', caption: 'day to go' });
    assert.deepEqual(stubCountdown('tomorrow'), { figure: '1', caption: 'day to go' });
  });
  it('names the day with no time under it', () => {
    assert.deepEqual(stubCountdown('tonight'), { figure: 'Tonight', caption: '' });
    assert.deepEqual(stubCountdown('today'), { figure: 'Today', caption: '' });
    assert.equal(stubCountdown('date TBD').figure, 'TBD');
  });
  it('shows any other label as it is', () => {
    assert.deepEqual(stubCountdown('3 days ago'), { figure: '3 days ago', caption: '' });
  });
});

describe('recentMonthLabel', () => {
  it('names the month and drops the current year', () => {
    assert.deepEqual(recentMonthLabel('2026-10-28', 2026), { month: 'October', year: null });
  });
  it('keeps an earlier year', () => {
    assert.deepEqual(recentMonthLabel('2024-01-05', 2026), { month: 'January', year: '2024' });
  });
  it('returns null for missing or bad dates', () => {
    assert.equal(recentMonthLabel(null, 2026), null);
    assert.equal(recentMonthLabel('2026-13-01', 2026), null);
    assert.equal(recentMonthLabel('soon', 2026), null);
  });
});

describe('groupMonthLabels', () => {
  it('labels only the first row of each month', () => {
    const labels = groupMonthLabels(
      ['2026-10-28', '2026-08-16', '2026-07-26', '2026-07-24', '2025-07-11', null],
      2026,
    );
    assert.deepEqual(labels.map((l) => l && `${l.month}${l.year ? ` ${l.year}` : ''}`), [
      'October',
      'August',
      'July',
      null,
      'July 2025',
      null,
    ]);
  });
});
