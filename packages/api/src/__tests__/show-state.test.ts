import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deriveShowState } from '../show-state';

const NOW = new Date('2026-12-09T15:00:00');

describe('deriveShowState', () => {
  it('keeps a past date past even when the user says they have tickets', () => {
    assert.equal(deriveShowState({ date: '2025-06-01', hasTickets: true }, NOW), 'past');
  });

  it('marks a future show ticketed when the user has tickets', () => {
    assert.equal(deriveShowState({ date: '2027-02-07', hasTickets: true }, NOW), 'ticketed');
  });

  it('treats a seat as tickets even when hasTickets is false', () => {
    assert.equal(
      deriveShowState({ date: '2027-02-07', hasTickets: false, seat: 'GA' }, NOW),
      'ticketed',
    );
  });

  it('treats a price as tickets', () => {
    assert.equal(deriveShowState({ date: '2027-02-07', pricePaid: '45.00' }, NOW), 'ticketed');
  });

  it('marks a future show with no ticket signal as watching', () => {
    assert.equal(deriveShowState({ date: '2027-02-07' }, NOW), 'watching');
    assert.equal(deriveShowState({ date: '2027-02-07', hasTickets: false }, NOW), 'watching');
  });

  it('does not treat a show tomorrow as past', () => {
    assert.notEqual(deriveShowState({ date: '2026-12-10' }, NOW), 'past');
  });
});
