import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  groupMonthLabels,
  kindAtVenue,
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
  it('handles tonight, started and TBD', () => {
    assert.equal(stubCountdown('tonight').figure, 'Tonight');
    assert.deepEqual(stubCountdown('started'), { figure: 'Now', caption: 'doors are open' });
    assert.equal(stubCountdown('date TBD').figure, 'TBD');
  });
  it('keeps a live clock label as the figure', () => {
    assert.deepEqual(stubCountdown('23h 04m'), { figure: '23h 04m', caption: 'until doors' });
    assert.deepEqual(stubCountdown('00:14:09'), { figure: '00:14:09', caption: 'until doors' });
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

describe('kindAtVenue', () => {
  it('joins kind, venue and city', () => {
    assert.equal(kindAtVenue('Concert', 'Fox Theater', 'Oakland'), 'Concert at Fox Theater, Oakland');
    assert.equal(kindAtVenue('Comedy', 'The Masonic', null), 'Comedy at The Masonic');
  });
});
