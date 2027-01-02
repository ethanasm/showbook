import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { showClock, zoneLabel, type ClockedShow } from '../show-clock';

const show: ClockedShow = {
  id: 's', date: '2027-02-20', endDate: null, performanceId: 'p', venueId: 'v', sourceRefs: null, ticketStatus: null,
  venue: { timeZone: 'America/Los_Angeles' },
};
const listed = {
  localDate: '2027-02-20', localTime: '23:00:00', timeZone: null, endsAt: null, source: 'ticketmaster', lastSeenAt: new Date(),
};
const plan = {
  showId: 's', forDate: '2027-02-20', doorsTime: '22:00:00', endsTime: '01:00:00', entrance: null, entryNotes: null, updatedAt: new Date(),
};

describe('showClock', () => {
  it('puts a late end on the next day', () => {
    assert.deepEqual(showClock(show, listed, plan), {
      zone: 'PT', timeZone: 'America/Los_Angeles', start: '23:00', doors: '22:00', ends: '01:00',
      dayStartsAt: '2027-02-20T08:00:00.000Z', doorsAt: '2027-02-21T06:00:00.000Z', startsAt: '2027-02-21T07:00:00.000Z',
      endsAt: '2027-02-21T09:00:00.000Z', overAt: '2027-02-21T12:00:00.000Z',
    });
  });

  it("stays tonight's until an end after 4 AM", () => {
    assert.equal(showClock(show, listed, { ...plan, endsTime: '05:00' })!.overAt, '2027-02-21T13:00:00.000Z');
  });

  it('drops times given for another day', () => {
    const moved = { ...show, date: '2027-03-20' };
    const clock = showClock(moved, listed, plan)!;
    assert.deepEqual([clock.start, clock.doors, clock.ends], [null, null, null]);
    assert.equal(clock.dayStartsAt, '2027-03-20T07:00:00.000Z');
  });

  it("takes a ticket's start where no listing has one, and a listing's end", () => {
    const own = { ...show, performanceId: null, sourceRefs: { startTime: '19:30' } };
    assert.equal(showClock(own, null, null)!.startsAt, '2027-02-21T03:30:00.000Z');
    const clock = showClock(show, { ...listed, endsAt: new Date('2027-02-21T07:30:00Z') }, null)!;
    assert.equal(clock.ends, '23:30');
  });

  it('follows a change of plans, and only on the day it is about', () => {
    const change = { forDate: '2027-02-20', status: 'scheduled' as const, startTime: '21:00:00', timeZone: null };
    const ends = { ...listed, endsAt: new Date('2027-02-21T07:30:00Z') };
    const clock = showClock(show, ends, null, change)!;
    assert.deepEqual([clock.start, clock.startsAt, clock.ends], ['21:00', '2027-02-21T05:00:00.000Z', null], 'the old end went with the old start');
    assert.equal(showClock(show, ends, null, { ...change, startTime: null })!.ends, '23:30');
    assert.equal(showClock(show, ends, null, { ...change, forDate: '2027-02-21' })!.start, '23:00');
  });

  it("gives no instants without the venue's zone, and nothing without a date", () => {
    const clock = showClock({ ...show, venue: { timeZone: null } }, listed, plan)!;
    assert.deepEqual([clock.zone, clock.start, clock.dayStartsAt, clock.overAt], [null, '23:00', null, null]);
    assert.equal(showClock({ ...show, date: null }, null, null), null);
  });

  it("works out a new venue's zone from where it is", () => {
    const clock = showClock({ ...show, venue: { timeZone: null, latitude: 34.05, longitude: -118.24 } }, listed, plan)!;
    assert.deepEqual([clock.zone, clock.startsAt], ['PT', '2027-02-21T07:00:00.000Z']);
  });

  it('runs a festival to its last day, whatever end its first day has', () => {
    assert.equal(showClock({ ...show, endDate: '2027-02-22' }, listed, { ...plan, endsTime: '05:00' })!.overAt, '2027-02-23T12:00:00.000Z');
  });
});

it('zoneLabel is short everywhere', () => {
  const day = new Date('2027-02-20T12:00:00Z');
  assert.deepEqual(['America/Los_Angeles', 'America/New_York', 'Europe/London'].map((z) => zoneLabel(z, day)), ['PT', 'ET', 'GMT']);
});
