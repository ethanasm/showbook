import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatWait, showDayArrived, showNight, type ShowClock, type ShowNightInput } from '../utils/show-night';

const at = (iso: string) => Date.parse(iso);
/** Feb 20, 2027 in Berkeley, eight hours behind UTC. */
const clock: ShowClock = {
  zone: 'PT', start: '19:00', doors: '18:30', ends: null,
  dayStartsAt: '2027-02-20T08:00:00Z', doorsAt: '2027-02-21T02:30:00Z', startsAt: '2027-02-21T03:00:00Z',
  endsAt: null, overAt: '2027-02-21T12:00:00Z',
};
const ticket: ShowNightInput = { state: 'ticketed', kind: 'concert', date: '2027-02-20', endDate: null, clock };
const say = (show: ShowNightInput, iso: string) => {
  const { phase, look, tag, lead, hint } = showNight(show, at(iso));
  return [phase, look, tag, lead, hint].join(' | ');
};

describe('showNight', () => {
  it('counts the days on the venue calendar', () => {
    assert.equal(say(ticket, '2027-02-12T20:00:00Z'), 'ahead | daily |  | 8 days to go | ');
    // Already Feb 20 in UTC, still the 19th in Berkeley.
    assert.equal(say(ticket, '2027-02-20T07:59:00Z'), 'ahead | daily |  | Tomorrow | ');
  });

  it('takes the show-day look from midnight at the venue to the start', () => {
    assert.equal(say(ticket, '2027-02-20T08:00:00Z'), 'today | night | Tonight | 18h 30m | Until doors');
    assert.equal(say(ticket, '2027-02-21T01:48:00Z'), 'today | night | Tonight | 42m | Until doors');
    assert.equal(say(ticket, '2027-02-21T02:30:00Z'), 'today | night | Tonight | Doors open | Starts 7 PM PT');
  });

  it('never makes up doors, a start or an end', () => {
    const noDoors = { ...ticket, clock: { ...clock, doors: null, doorsAt: null } };
    assert.equal(say(noDoors, '2027-02-21T01:48:00Z'), 'today | night | Tonight | Tonight | Venue time');
    const noStart = { ...noDoors, clock: { ...noDoors.clock, start: null, startsAt: null } };
    assert.equal(say(noStart, '2027-02-20T18:00:00Z'), 'today | night | Today | Today | Time not confirmed');
    assert.equal(say(noStart, '2027-02-21T09:00:00Z'), 'today | night | Tonight | Tonight | Time not confirmed');
    assert.equal(say(ticket, '2027-02-21T06:00:00Z'), 'live | night | Tonight | Started | 7 PM PT');
  });

  it('says a matinee is today', () => {
    const matinee = { ...ticket, clock: { ...clock, start: '13:00', doors: null, doorsAt: null, startsAt: '2027-02-20T21:00:00Z' } };
    assert.equal(showNight(matinee, at('2027-02-20T17:00:00Z')).tag, 'Today');
  });

  it('is live until its known end, past 4 AM too, then wraps up until the morning', () => {
    const late = { ...ticket, clock: { ...clock, ends: '01:00', endsAt: '2027-02-21T09:00:00Z' } };
    assert.equal(say(late, '2027-02-21T08:15:00Z'), 'live | night | Tonight | Live now | Ends 1 AM PT');
    assert.equal(say(late, '2027-02-21T09:00:00Z'), 'wrap | archive | Show ended | Show ended | Thanks for coming');
    assert.equal(showNight(late, at('2027-02-21T12:00:00Z')).phase, 'past');
    const later = { ...ticket, clock: { ...clock, ends: '05:00', endsAt: '2027-02-21T13:00:00Z', overAt: '2027-02-21T13:00:00Z' } };
    assert.equal(showNight(later, at('2027-02-21T12:30:00Z')).lead, 'Live now');
    assert.equal(showNight(later, at('2027-02-21T13:00:00Z')).phase, 'past');
  });

  it('keeps the show-day look to an active ticket', () => {
    const during = '2027-02-21T01:48:00Z';
    assert.equal(showNight({ ...ticket, state: 'watching' }, at(during)).look, 'daily');
    assert.equal(say({ ...ticket, ticketStatus: 'cancelled' }, during), 'cancelled | archive | Cancelled | Cancelled | ');
    assert.equal(say({ ...ticket, schedule: 'postponed' }, during), 'postponed | archive | Postponed | Awaiting a date | ');
    assert.equal(showNight({ ...ticket, state: 'past' }, at(during)).phase, 'past');
    assert.equal(showNight({ ...ticket, ticketStatus: 'sold_out', schedule: 'rescheduled' }, at(during)).look, 'night');
  });

  it('says a festival is on now after its first day, and follows its last', () => {
    const festival = { ...ticket, kind: 'festival', endDate: '2027-02-22', clock: { ...clock, overAt: '2027-02-23T12:00:00Z' } };
    assert.equal(showNight(festival, at('2027-02-21T01:48:00Z')).lead, '42m');
    assert.equal(showNight(festival, at('2027-02-22T20:00:00Z')).lead, 'On now');
    assert.equal(showNight(festival, at('2027-02-23T12:00:00Z')).phase, 'past');
  });

  it('has no day to count to without a date', () => {
    assert.deepEqual(showNight({ ...ticket, state: 'watching', date: null, clock: null }).lead, 'Date to come');
    assert.equal(showNight({ ...ticket, date: null, clock: null }).days, null);
  });

  it("uses the reader's own clock where the venue's zone isn't known", () => {
    const bare = { ...ticket, clock: null };
    const local = (day: number, hour: number) => new Date(2027, 1, day, hour).getTime();
    assert.equal(showNight(bare, local(18, 12)).days, 2);
    assert.equal(showNight(bare, local(20, 12)).lead, 'Today');
    assert.equal(showNight(bare, local(21, 3)).lead, 'Tonight');
    assert.equal(showNight(bare, local(21, 4)).phase, 'past');
    assert.equal(showDayArrived(bare, local(20, 0)), true);
    assert.equal(showDayArrived(ticket, at('2027-02-20T07:59:00Z')), false);
    assert.equal(showDayArrived(ticket, at('2027-02-20T08:00:00Z')), true);
  });
});

it('formatWait never reads zero', () => {
  assert.deepEqual([1, 60_000, 3_600_000, 3_660_001].map(formatWait), ['1m', '1m', '1h', '1h 2m']);
});
