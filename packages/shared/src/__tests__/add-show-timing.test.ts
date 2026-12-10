import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyShowDate,
  daysFromToday,
  destinationName,
  relativeDayLabel,
  saveLabel,
} from '../utils/add-show-timing';

// Late evening, so a UTC-based comparison would already be "tomorrow"
// in zones west of UTC; the helpers must stay on the local calendar day.
const NOW = new Date(2026, 11, 9, 22, 30);

describe('daysFromToday', () => {
  it('counts whole calendar days', () => {
    assert.equal(daysFromToday('2027-02-07', NOW), 60);
    assert.equal(daysFromToday('2026-12-09', NOW), 0);
    assert.equal(daysFromToday('2026-12-06', NOW), -3);
  });

  it('returns null for an empty or malformed date', () => {
    assert.equal(daysFromToday('', NOW), null);
    assert.equal(daysFromToday('Feb 7', NOW), null);
  });
});

describe('classifyShowDate', () => {
  it('classifies the Wolf Parade date as upcoming', () => {
    assert.equal(classifyShowDate('2027-02-07', NOW), 'upcoming');
  });

  it('treats today as upcoming and yesterday as past', () => {
    assert.equal(classifyShowDate('2026-12-09', NOW), 'upcoming');
    assert.equal(classifyShowDate('2026-12-08', NOW), 'past');
  });

  it('returns null with no date', () => {
    assert.equal(classifyShowDate('', NOW), null);
  });
});

describe('relativeDayLabel', () => {
  it('names near days', () => {
    assert.equal(relativeDayLabel('2026-12-09', NOW), 'today');
    assert.equal(relativeDayLabel('2026-12-10', NOW), 'tomorrow');
    assert.equal(relativeDayLabel('2026-12-08', NOW), 'yesterday');
  });

  it('counts days within a year', () => {
    assert.equal(relativeDayLabel('2027-02-07', NOW), 'in 60 days');
    assert.equal(relativeDayLabel('2026-12-06', NOW), '3 days ago');
  });

  it('switches to years past a year', () => {
    assert.equal(relativeDayLabel('2025-12-01', NOW), '1 year ago');
    assert.equal(relativeDayLabel('2022-06-01', NOW), '4 years ago');
    assert.equal(relativeDayLabel('2029-01-01', NOW), 'in 2 years');
  });

  it('is empty with no date', () => {
    assert.equal(relativeDayLabel('', NOW), '');
  });
});

describe('saveLabel', () => {
  it('names the destination', () => {
    assert.equal(saveLabel('2027-02-07', false, NOW), 'Add to Upcoming');
    assert.equal(saveLabel('2024-05-01', false, NOW), 'Add to Logbook');
    assert.equal(destinationName('past'), 'Logbook');
  });

  it('falls back when there is no date yet', () => {
    assert.equal(saveLabel('', false, NOW), 'Add show');
  });

  it('keeps "Save changes" in edit mode', () => {
    assert.equal(saveLabel('2027-02-07', true, NOW), 'Save changes');
  });
});
