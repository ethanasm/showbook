import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  directionsUrl,
  eveningSource,
  formatWait,
  planProblem,
  readClockTime,
  seatLabel,
  showDayArrived,
  showNight,
  ticketDate,
  venueStamp,
  withMemory,
  withPlan,
  type ShowClock,
  type ShowNightInput,
} from '../utils/show-night';
import { countsAsSeen, pastShowLabel } from '../constants/states';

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

  it('says a show has moved until its night comes', () => {
    const moved = { ...ticket, schedule: 'rescheduled' as const };
    assert.equal(showNight(moved, at('2027-02-10T20:00:00Z')).tag, 'Rescheduled');
    assert.equal(showNight({ ...moved, state: 'watching' }, at('2027-02-10T20:00:00Z')).tag, 'Rescheduled');
    assert.equal(showNight(moved, at('2027-02-21T01:48:00Z')).tag, 'Tonight');
  });

  it('says a festival is on now after its first day, and follows its last', () => {
    const festival = { ...ticket, kind: 'festival', endDate: '2027-02-22', clock: { ...clock, overAt: '2027-02-23T12:00:00Z' } };
    assert.equal(showNight(festival, at('2027-02-21T01:48:00Z')).lead, '42m');
    assert.equal(showNight(festival, at('2027-02-22T20:00:00Z')).lead, 'On now');
    assert.equal(showNight(festival, at('2027-02-23T12:00:00Z')).phase, 'past');
    // Its first night ending isn't the end of it.
    const ends = { ...festival, clock: { ...festival.clock, ends: '22:00', endsAt: '2027-02-21T06:00:00Z' } };
    assert.equal(say(ends, '2027-02-21T06:30:00Z'), 'live | night | On now | On now | ');
    assert.equal(showNight({ ...ends, state: 'watching' }, at('2027-02-22T20:00:00Z')).lead, 'On now');
    assert.equal(showNight({ ...ends, state: 'watching' }, at('2027-02-23T12:00:00Z')).lead, 'Date passed');
  });

  it('still says cancelled once the night has passed', () => {
    assert.equal(showNight({ ...ticket, state: 'past', ticketStatus: 'cancelled' }, at('2027-02-25T20:00:00Z')).tag, 'Cancelled');
  });

  it('has no day to count to without a date', () => {
    assert.deepEqual(showNight({ ...ticket, state: 'watching', date: null, clock: null }).lead, 'Date TBD');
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

describe('the evening in words', () => {
  const now = at('2027-02-21T01:48:00Z');
  const plan = { doors: '18:30', ends: null, entrance: 'North gate', entryNotes: null, updatedAt: '2027-02-21T01:12:00Z' };
  const listing = { source: 'ticketmaster', checkedAt: '2027-02-20T04:10:00Z' };

  it('stamps an instant on the venue clock', () => {
    assert.equal(venueStamp('2027-02-21T01:12:00Z', ticket, now), '5:12 PM PT');
    assert.equal(venueStamp('2027-02-20T04:10:00Z', ticket, now), 'Feb 19, 8:10 PM PT');
  });

  it('writes the date of a night, a festival and no date', () => {
    assert.equal(ticketDate(ticket, { now }), 'Sat, Feb 20 · 7 PM PT');
    assert.equal(ticketDate(ticket, { withYear: true, now }), 'Sat, Feb 20, 2027 · 7 PM PT');
    assert.equal(ticketDate({ date: '2024-08-09', endDate: '2024-08-11' }, { now }), 'Fri, Aug 9 – Sun, Aug 11, 2024');
    assert.equal(ticketDate({ date: null }, { now }), 'Date TBD');
  });

  it('says who each time came from', () => {
    const show = { date: ticket.date, clock };
    assert.deepEqual(eveningSource({ ...show, plan, listing }, now), {
      title: 'Your schedule',
      sub: 'Edited by you · 5:12 PM PT',
      sources: [
        { label: 'Start', text: 'Ticketmaster · Checked Feb 19, 8:10 PM PT' },
        { label: 'Doors, Entrance', text: 'Edited by you · 5:12 PM PT' },
      ],
    });
    const email = { savedAt: plan.updatedAt };
    assert.deepEqual(eveningSource({ ...show, plan: { ...plan, entryNotes: 'Bring ID' }, listing, email }, now), {
      title: 'From the venue',
      sub: 'Venue email · 5:12 PM PT',
      sources: [
        { label: 'Start', text: 'Ticketmaster · Checked Feb 19, 8:10 PM PT' },
        { label: 'Doors, Entrance', text: 'Venue email · 5:12 PM PT' },
        { label: 'Notes', text: 'Your own entry' },
      ],
    });
    // The email named only the door to use.
    const half = eveningSource({ ...show, plan, listing: null, email: { ...email, gave: { doors: false, entrance: true } } }, now);
    assert.deepEqual([half.title, half.sources.slice(1)], ['From the venue', [
      { label: 'Entrance', text: 'Venue email · 5:12 PM PT' },
      { label: 'Doors', text: 'Your own entry' },
    ]]);
    // Edited after the email was saved.
    assert.equal(eveningSource({ ...show, plan, listing, email: { savedAt: '2027-02-20T20:00:00Z' } }, now).title, 'Your schedule');
    assert.equal(eveningSource({ ...show, plan: null, listing }, now).title, 'Event timing');
    assert.deepEqual(eveningSource({ date: ticket.date, clock: null, plan: null, listing: null }, now), {
      title: 'Entry details pending', sub: 'No times confirmed yet', sources: [],
    });
  });

  it('keeps a seat range on one line', () => {
    assert.equal(seatLabel('Row 9 · 14–15'), 'Row 9 · 14\u2060–\u206015');
  });

  it('routes to the place, then the point, then the name', () => {
    const venue = { name: 'Greek Theatre', city: 'Berkeley', latitude: 37.87, longitude: -122.25 };
    assert.match(directionsUrl({ ...venue, googlePlaceId: 'abc' }), /destination=Greek\+Theatre%2C\+Berkeley&destination_place_id=abc/);
    assert.match(directionsUrl(venue), /destination=37\.87%2C-122\.25$/);
    assert.match(directionsUrl({ name: 'The Cellar', city: 'Unknown' }), /destination=The\+Cellar$/);
  });
});

describe('readClockTime', () => {
  it('reads times as people type them', () => {
    const cases: [string, string | null][] = [
      ['6:30 PM', '18:30'], ['630pm', '18:30'], ['6.30', '18:30'], ['7', '19:00'], ['12', '12:00'], ['11 a.m.', '11:00'],
      ['18:30', '18:30'], ['09:15', '09:15'], ['0:30', '00:30'], ['12am', '00:00'],
      ['25:00', null], ['7:75', null], ['13 pm', null], ['soon', null], ['', null],
    ];
    for (const [text, time] of cases) assert.equal(readClockTime(text), time, text);
  });
  it('takes an end after midnight for what it is', () => {
    assert.equal(readClockTime('1', { late: true }), '01:00');
    assert.equal(readClockTime('12:30', { late: true }), '00:30');
    assert.equal(readClockTime('10', { late: true }), '22:00');
  });
});

describe('withPlan', () => {
  const input = { doors: '18:00', ends: '00:30', entrance: null, entryNotes: null };
  const now = at('2027-02-21T01:48:00Z');

  it('works the evening out as the server will', () => {
    const next = withPlan({ date: ticket.date!, clock, plan: null }, { start: '19:30', ...input }, now);
    assert.equal(next.clock?.doorsAt, '2027-02-21T02:00:00.000Z');
    assert.equal(next.clock?.startsAt, '2027-02-21T03:30:00.000Z');
    assert.equal(next.clock?.endsAt, '2027-02-21T08:30:00.000Z');
    assert.equal(next.clock?.overAt, clock.overAt);
    assert.equal(next.plan.updatedAt, '2027-02-21T01:48:00.000Z');
  });

  it("leaves a listing's start and end, and clears ours", () => {
    const listed = { ...clock, ends: '22:00', endsAt: '2027-02-21T06:00:00Z' };
    const next = withPlan({ date: ticket.date!, clock: listed, plan: null }, { ...input, ends: null, doors: null }, now);
    assert.deepEqual([next.clock?.start, next.clock?.ends, next.clock?.doorsAt], ['19:00', '22:00', null]);
    const mine = withPlan({ date: ticket.date!, clock: listed, plan: { ...input, updatedAt: '' } }, { ...input, ends: null }, now);
    assert.deepEqual([mine.clock?.ends, mine.clock?.endsAt], [null, null]);
  });

  it('agrees with the server on the day the clocks change', () => {
    const spring = { ...clock, timeZone: 'America/Los_Angeles', dayStartsAt: '2027-03-14T08:00:00.000Z' };
    const next = withPlan({ date: '2027-03-14', clock: spring, plan: null }, { ...input, start: '19:00' }, now);
    assert.deepEqual([next.clock?.doorsAt, next.clock?.startsAt], ['2027-03-15T01:00:00.000Z', '2027-03-15T02:00:00.000Z']);
  });

  it('keeps the entrance but not the times when the show has moved since', () => {
    const next = withPlan({ date: '2027-03-01', clock, plan: null }, { ...input, entrance: 'North gate', forDate: '2027-02-20', start: '18:30' }, now);
    assert.equal(next.clock, clock);
    assert.deepEqual([next.plan.doors, next.plan.ends, next.plan.entrance], [null, null, 'North gate']);
    const own = { doors: '18:00', ends: null, entrance: null, entryNotes: null, updatedAt: '' };
    assert.equal(withPlan({ date: '2027-03-01', clock, plan: own }, { ...input, forDate: '2027-02-20' }, now).plan.doors, '18:00');
  });

  it('copes with a show that has no date, or an old copy with no clock', () => {
    assert.equal(withPlan({ date: null, clock: null }, input, now).clock, null);
    assert.equal(withPlan({ date: '2027-02-20' }, input, now).clock?.doorsAt, null);
  });
});

describe('planProblem', () => {
  it('only minds doors after the start', () => {
    assert.match(planProblem({ start: '19:00', doors: '19:30' })!, /7 PM/);
    assert.equal(planProblem({ start: '19:00', doors: '19:00' }), null);
    assert.equal(planProblem({ start: null, doors: '19:30' }), null);
  });
});

describe('withMemory', () => {
  it('goes below the note, once per id, and the same words can be added again', () => {
    const one = withMemory({ notes: 'By the fountain.\n' }, { id: 'a', text: ' Best encore. ' });
    assert.deepEqual(one, { notes: 'By the fountain.\n\nBest encore.', memoryIds: ['a'] });
    const two = withMemory(one, { id: 'b', text: 'Best encore.' });
    assert.equal(two.notes, 'By the fountain.\n\nBest encore.\n\nBest encore.');
    assert.deepEqual(withMemory(two, { id: 'a', text: 'Best encore.' }), two);
    assert.equal(withMemory({ notes: null, memoryIds: null }, { id: 'a', text: 'First' }).notes, 'First');
  });
});

describe('what became of a past show', () => {
  it('is Attended and counted, unless it was missed, sold or cancelled', () => {
    const cases = [
      [{}, 'Attended', true],
      [{ attendance: null, ticketStatus: 'sold_out' }, 'Attended', true],
      [{ attendance: 'missed' }, 'Missed', false],
      [{ attendance: 'sold', ticketStatus: 'cancelled' }, 'Sold', false],
      [{ ticketStatus: 'cancelled' }, 'Cancelled', false],
    ] as const;
    for (const [show, label, seen] of cases) assert.deepEqual([pastShowLabel(show), countsAsSeen(show)], [label, seen]);
  });
});
