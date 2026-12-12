import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CENTERED_COLUMN_WIDTH,
  centeredColumnMaxWidth,
  dangerAlertColors,
  firstName,
  firstRunStepLabel,
  formatLastOnline,
  formatStorage,
  initials,
  progressSegments,
  quotaFraction,
} from '../system-states';
import { DARK_COLORS, LIGHT_COLORS } from '../theme-utils';

describe('centeredColumnMaxWidth', () => {
  it('is full width on phone and 480 on medium and tablet', () => {
    assert.equal(centeredColumnMaxWidth('phone'), undefined);
    assert.equal(centeredColumnMaxWidth('medium'), 480);
    assert.equal(centeredColumnMaxWidth('tablet'), 480);
    assert.equal(CENTERED_COLUMN_WIDTH, 480);
  });
});

describe('progressSegments', () => {
  it('marks steps up to the current one done', () => {
    assert.deepEqual(progressSegments(1, 4), ['done', 'todo', 'todo', 'todo']);
    assert.deepEqual(progressSegments(3, 4), ['done', 'done', 'done', 'todo']);
    assert.deepEqual(progressSegments(4, 4), ['done', 'done', 'done', 'done']);
  });

  it('clamps out-of-range and invalid input', () => {
    assert.deepEqual(progressSegments(0, 2), ['todo', 'todo']);
    assert.deepEqual(progressSegments(9, 2), ['done', 'done']);
    assert.deepEqual(progressSegments(-1, 2), ['todo', 'todo']);
    assert.deepEqual(progressSegments(Number.NaN, 2), ['todo', 'todo']);
    assert.deepEqual(progressSegments(1, Number.NaN), []);
    assert.deepEqual(progressSegments(1, -3), []);
  });
});

describe('firstRunStepLabel', () => {
  it('reads in sentence case', () => {
    assert.equal(firstRunStepLabel(2, 4), 'Step 2 of 4');
    assert.equal(firstRunStepLabel(4, 4, true), 'Step 4 of 4 · Optional');
  });
});

describe('firstName', () => {
  it('takes the first word of the name', () => {
    assert.equal(firstName({ name: 'Ethan Tester', email: 'e@x.dev' }), 'Ethan');
    assert.equal(firstName({ name: '  Cher  ', email: 'c@x.dev' }), 'Cher');
  });

  it('falls back to the email local part, then "friend"', () => {
    assert.equal(firstName({ name: null, email: 'robin@x.dev' }), 'Robin');
    assert.equal(firstName({ name: '   ', email: 'robin@x.dev' }), 'Robin');
    assert.equal(firstName({ name: null, email: '@x.dev' }), 'friend');
  });
});

describe('initials', () => {
  it('uses the first and last word', () => {
    assert.equal(initials({ name: 'Ethan Tester', email: 'e@x.dev' }), 'ET');
    assert.equal(initials({ name: 'mary ann evans', email: 'm@x.dev' }), 'ME');
    assert.equal(initials({ name: 'Cher', email: 'c@x.dev' }), 'C');
  });

  it('falls back to the email, then "?"', () => {
    assert.equal(initials({ name: null, email: 'robin@x.dev' }), 'R');
    assert.equal(initials({ name: '', email: '' }), '?');
  });
});

describe('formatLastOnline', () => {
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  it('buckets by minutes, hours and days', () => {
    assert.equal(formatLastOnline(new Date(now - 20_000), now), 'just now');
    assert.equal(formatLastOnline(new Date(now - 5 * 60_000), now), '5m ago');
    assert.equal(formatLastOnline(new Date(now - 3 * 3_600_000), now), '3h ago');
    assert.equal(formatLastOnline(new Date(now - 50 * 3_600_000), now), '2d ago');
  });

  it('reads "just now" for future and invalid dates', () => {
    assert.equal(formatLastOnline(new Date(now + 60_000), now), 'just now');
    assert.equal(formatLastOnline(new Date(Number.NaN), now), 'just now');
  });

  it('defaults to the current time', () => {
    assert.equal(formatLastOnline(new Date()), 'just now');
  });
});

describe('formatStorage', () => {
  it('picks GB, MB or KB', () => {
    assert.equal(formatStorage(4.9 * 1024 ** 3), '4.9 GB');
    assert.equal(formatStorage(512 * 1024 ** 2), '512 MB');
    assert.equal(formatStorage(12 * 1024), '12 KB');
  });

  it('reads 0 KB for zero, negative and invalid input', () => {
    assert.equal(formatStorage(0), '0 KB');
    assert.equal(formatStorage(-5), '0 KB');
    assert.equal(formatStorage(Number.NaN), '0 KB');
  });
});

describe('quotaFraction', () => {
  it('is used over limit, clamped', () => {
    assert.equal(quotaFraction(1, 4), 0.25);
    assert.equal(quotaFraction(10, 4), 1);
    assert.equal(quotaFraction(0, 4), 0);
    assert.equal(quotaFraction(-1, 4), 0);
  });

  it('treats a missing limit as full', () => {
    assert.equal(quotaFraction(1, 0), 1);
    assert.equal(quotaFraction(1, Number.NaN), 1);
  });
});

describe('dangerAlertColors', () => {
  it('draws the danger token on its tint in both modes', () => {
    assert.deepEqual(dangerAlertColors('light'), { background: '#FFE5E6', text: LIGHT_COLORS.danger });
    assert.deepEqual(dangerAlertColors('dark'), { background: '#45201F', text: DARK_COLORS.danger });
  });
});
