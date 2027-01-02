import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { livePlan, nextLivePlan, type LiveShow } from '../utils/live-plan';

const at = (iso: string) => Date.parse(iso);
/** Feb 20, 2027 in Berkeley, eight hours behind UTC: doors 6:30, show 7, ends 11. */
const clock = {
  zone: 'PT', timeZone: 'America/Los_Angeles', start: '19:00', doors: '18:30', ends: '23:00',
  dayStartsAt: '2027-02-20T08:00:00Z', doorsAt: '2027-02-21T02:30:00Z', startsAt: '2027-02-21T03:00:00Z',
  endsAt: '2027-02-21T07:00:00Z', overAt: '2027-02-21T12:00:00Z',
};
const show: LiveShow = {
  id: 'a', title: 'Golden Hour', state: 'ticketed', kind: 'concert', date: '2027-02-20', endDate: null,
  venue: { name: 'Greek Theatre', city: 'Berkeley' }, seat: 'Sec C · Row 9 · 14-15', ticketUrl: 'https://tickets.example.com/1', clock,
};
const say = (one: LiveShow, iso: string) => {
  const live = livePlan(one, { now: at(iso) });
  if (!live) return null;
  const { plan, staleAt } = live;
  return [plan.countTo ? `${plan.countWords} ${new Date(plan.countTo).toISOString().slice(11, 16)}` : plan.pill, `then ${plan.later}`, staleAt && new Date(staleAt).toISOString().slice(11, 16)].join(' | ');
};

describe('livePlan', () => {
  it('appears four hours before the doors and goes at the known end', () => {
    assert.equal(say(show, '2027-02-20T22:29:00Z'), null);
    assert.equal(say(show, '2027-02-20T22:30:00Z'), 'to doors 02:30 | then Show day | 02:30');
    assert.equal(say(show, '2027-02-21T02:30:00Z'), 'Doors open | then Started | 03:00');
    assert.equal(say(show, '2027-02-21T03:00:00Z'), 'Live now | then Show ended | 07:00');
    assert.equal(say(show, '2027-02-21T07:00:00Z'), null);
  });

  it('never says a show ended that nobody confirmed the end of', () => {
    const open = { ...show, clock: { ...clock, ends: null, endsAt: null } };
    assert.equal(say(open, '2027-02-21T06:59:00Z'), 'Started | then Started | ');
    assert.equal(say(open, '2027-02-21T12:00:00Z'), null);
  });

  it('counts to the start without doors, and needs one of the two', () => {
    const noDoors = { ...show, clock: { ...clock, doors: null, doorsAt: null } };
    assert.equal(say(noDoors, '2027-02-21T01:00:00Z'), 'to start 03:00 | then Started | 03:00');
    const doorsOnly = { ...show, clock: { ...clock, start: null, startsAt: null } };
    assert.equal(say(doorsOnly, '2027-02-21T02:31:00Z'), 'Doors open | then Doors open | ');
    assert.equal(say({ ...show, clock: { ...clock, doorsAt: null, startsAt: null } }, '2027-02-21T01:00:00Z'), null);
  });

  it('is only for a ticket to a show that goes ahead', () => {
    const now = '2027-02-21T01:00:00Z';
    assert.equal(say({ ...show, state: 'watching' }, now), null);
    assert.equal(say({ ...show, ticketStatus: 'cancelled' }, now), null);
    assert.equal(say({ ...show, schedule: 'postponed' }, now), null);
  });

  it("covers a festival's first day, whose times it has", () => {
    const festival = { ...show, endDate: '2027-02-22', clock: { ...clock, overAt: '2027-02-23T12:00:00Z' } };
    assert.equal(say(festival, '2027-02-21T04:00:00Z'), 'Live now | then Show ended | 07:00');
    assert.equal(say(festival, '2027-02-21T20:00:00Z'), null);
  });

  it('has the place, seat and times at the venue', () => {
    const { plan } = livePlan(show, { now: at('2027-02-21T01:48:00Z') })!;
    assert.equal(plan.place, 'Greek Theatre · Berkeley');
    const away = livePlan({ ...show, place: { name: 'Zellerbach Hall', address: '101 Zellerbach' } }, { now: at('2027-02-21T01:00:00Z') });
    assert.equal(away!.plan.place, 'Zellerbach Hall · Berkeley');
    assert.match(plan.seat!, /^Sec C · Row 9 · 14/);
    assert.deepEqual(plan.times.map(({ label, value }) => `${label} ${value}`), ['Doors 6:30 PM', 'Show 7 PM', 'Ends 11 PM']);
    assert.equal(plan.foot, 'Pacific time');
    assert.equal(plan.button, 'Open tickets');
    assert.equal(livePlan({ ...show, ticketUrl: null }, { now: at('2027-02-21T01:48:00Z'), offline: true })!.plan.foot, 'Plan saved offline');
    assert.equal(livePlan({ ...show, ticketUrl: null }, { now: at('2027-02-21T01:48:00Z') })!.plan.button, 'Open show');
  });

  it('gives iOS nothing about the show when it is hidden', () => {
    const live = livePlan(show, { now: at('2027-02-21T01:48:00Z'), hidden: true })!;
    assert.doesNotMatch(JSON.stringify(live.plan), /Golden|Greek|Berkeley|Sec C|6:30|tickets/);
    assert.equal(live.plan.title, 'Show tonight');
    assert.equal(live.plan.pill, 'Private');
    assert.equal(live.plan.countTo, null);
    // Its title is true only until the show is over.
    assert.deepEqual([live.plan.later, live.staleAt], ['Show ended', at(clock.endsAt)]);
    const open = { ...show, clock: { ...clock, ends: null, endsAt: null } };
    assert.equal(livePlan(open, { now: at('2027-02-21T01:48:00Z'), hidden: true })!.staleAt, at(clock.overAt));
  });
});

describe('nextLivePlan', () => {
  const late: LiveShow = {
    ...show, id: 'b', title: 'Late Show',
    clock: { ...clock, doors: '21:00', start: '21:30', ends: null, doorsAt: '2027-02-21T05:00:00Z', startsAt: '2027-02-21T05:30:00Z', endsAt: null },
  };
  const pick = (shows: LiveShow[], iso: string) => nextLivePlan(shows, { now: at(iso) })?.showId ?? null;

  it('keeps the first of two until it ends', () => {
    assert.equal(pick([late, show], '2027-02-21T02:00:00Z'), 'a');
    assert.equal(pick([late, show], '2027-02-21T06:00:00Z'), 'a');
    assert.equal(pick([late, show], '2027-02-21T07:00:00Z'), 'b');
  });

  it('moves on from one whose end nobody knows', () => {
    const open = { ...show, clock: { ...clock, ends: null, endsAt: null } };
    assert.equal(pick([open, late], '2027-02-21T02:45:00Z'), 'a');
    assert.equal(pick([open, late], '2027-02-21T03:00:00Z'), 'b');
    assert.equal(pick([open, late], '2027-02-21T05:30:00Z'), 'b');
  });

  it('is null on a day without one', () => {
    assert.equal(pick([show, late], '2027-02-19T02:00:00Z'), null);
    assert.equal(pick([], '2027-02-21T02:00:00Z'), null);
  });
});
