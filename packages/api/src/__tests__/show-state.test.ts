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

  it('treats today as upcoming on a server west of UTC', () => {
    // The original bug: "2026-12-09" parsed as UTC midnight is
    // 2026-12-08 16:00 in Los Angeles, which sorted before local midnight.
    const prevTz = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      const evening = new Date('2026-12-09T20:00:00-08:00');
      assert.equal(deriveShowState({ date: '2026-12-09', hasTickets: true }, evening), 'ticketed');
      assert.equal(deriveShowState({ date: '2026-12-09' }, evening), 'watching');
      assert.equal(deriveShowState({ date: '2026-12-08' }, evening), 'past');
    } finally {
      if (prevTz === undefined) delete process.env.TZ;
      else process.env.TZ = prevTz;
    }
  });

  it("uses the client's day after UTC has rolled over to tomorrow", () => {
    // 7pm in New York is already the next day in UTC.
    const now = new Date('2026-12-10T00:30:00Z');
    assert.equal(
      deriveShowState({ date: '2026-12-09', hasTickets: true, clientToday: '2026-12-09' }, now),
      'ticketed',
    );
  });

  it("files yesterday's show as past for a client already in tomorrow", () => {
    // Just after midnight in Tokyo, logging last night's show.
    const now = new Date('2026-12-09T15:30:00Z');
    assert.equal(
      deriveShowState({ date: '2026-12-09', hasTickets: false, clientToday: '2026-12-10' }, now),
      'past',
    );
  });

  it('ignores a client day more than one day from UTC', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    assert.equal(
      deriveShowState({ date: '2026-12-20', clientToday: '2027-01-01' }, now),
      'watching',
    );
    assert.equal(
      deriveShowState({ date: '2026-12-09', clientToday: 'not-a-date' }, now),
      'watching',
    );
  });

  it('keeps a festival upcoming until its last day is behind us', () => {
    const run = { date: '2026-12-08', endDate: '2026-12-10', hasTickets: true };
    const on = (day: string) => deriveShowState({ ...run, clientToday: day }, new Date(`${day}T12:00:00Z`));
    assert.equal(on('2026-12-09'), 'ticketed');
    assert.equal(on('2026-12-10'), 'ticketed');
    assert.equal(on('2026-12-11'), 'past');
  });

  it('ignores an end date before the start', () => {
    assert.equal(deriveShowState({ date: '2026-12-20', endDate: '2026-12-01' }, NOW), 'watching');
  });
});
