import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { EmailImportTicket } from '@showbook/db';
import { cleanTime, fitTime, matchTicket, seatsAgree, mergeTickets, nameKey, ticketAdds, ticketStatus, type SavedShow } from '../ticket-match';

const ticket: EmailImportTicket = {
  headliner: 'A Lead Actor',
  production_name: 'Come From Away',
  venue_name: 'Julia Morgan Theater',
  venue_city: 'Berkeley',
  venue_state: 'California',
  date: '2027-02-20',
  time: '19:00',
  seat: 'Row C 4',
  price: '48.00',
  ticket_count: 2,
  kind_hint: 'theatre',
  confidence: 'high',
};
const evening: SavedShow = {
  id: 'evening',
  state: 'watching',
  kind: 'theatre',
  headliners: [],
  production: 'Come From Away',
  venueName: 'Julia Morgan Theatre',
  venueCity: 'Berkeley',
  date: '2027-02-20',
  endDate: null,
  time: '19:00',
  twoThatDay: true,
  seat: null,
  pricePaid: null,
  ticketCount: 1,
};
const matinee: SavedShow = { ...evening, id: 'matinee', time: '13:00' };

const verdict = (t: Partial<EmailImportTicket>, ...saved: SavedShow[]): string => {
  const match = matchTicket({ ...ticket, ...t }, saved);
  if (match.kind === 'none') return 'none';
  return match.kind === 'match' ? match.show.id : `ask ${match.shows.map((s) => s.id).join()}`;
};

describe('seatsAgree', () => {
  for (const [a, b, same] of [
    ['SEC Orchestra · ROW C · SEAT 4', 'Orchestra, Row C, Seat 4', true],
    ['SEC 101 · ROW C · SEAT 4', 'Section 101, Row C, Seats 3, 4', true],
    ['GA', 'ga', true],
    ['SEC 101 · ROW C · SEAT 4', 'Section 101, Row D, Seat 4', false],
    ['SEC 101 · ROW C · SEAT 5', 'Section 101, Row C, Seats 3, 4', false],
    ['SEAT 4', 'Row 4, Seat 9', false],
    ['C 4', 'Row C, Seat 4', true],
    ['Section 101 (Row C, Seat 4)', 'Section 101 (Row D, Seat 9)', false],
    ['GA (Floor)', 'GA (Balcony)', false],
    ['Orchestra (Left), Row C, Seat 4', 'Orchestra (Right), Row C, Seat 4', false],
    ['Section 101, Row 5', 'Section 101, Seat 5', false],
    ['Section 101, Row 5', 'Section 101, Row C, Seat 5', false],
    ['Section 12, Row 4', 'Section 12, Row 8, Seat 4', false],
    ['Balcony, Seat 4', 'Balcony, Row 4, Seat 9', false],
    ['Section 101, Row 2, Seat 2', 'Section 101, Row 2, Seats 4, 5 (2 tickets)', false],
    ['Section 101, Row 2, Seat 4', 'Section 101, Row 2, Seats 4, 5 (2 tickets)', true],
  ] as const) it(`${a} and ${b}: ${same}`, () => assert.deepEqual([seatsAgree(a, b), seatsAgree(b, a)], [same, same]));
});

describe('matchTicket', () => {
  const unlisted: SavedShow = { ...evening, id: 'unlisted', time: null, twoThatDay: false };
  const undated: SavedShow = { ...unlisted, id: 'undated', date: null };
  const festival: SavedShow = { ...unlisted, id: 'festival', endDate: '2027-02-22' };
  const comic: SavedShow = { ...unlisted, id: 'comic', kind: 'comedy', headliners: ['Comic A'], production: 'SF Comedy Fest' };
  const seated: SavedShow = { ...unlisted, id: 'seated', state: 'ticketed', seat: 'Row A 1' };

  for (const [name, t, saved, expected] of [
    ['the showing it names', {}, [matinee, evening], 'evening'],
    ['the only show that day', {}, [unlisted], 'unlisted'],
    ['nothing when only the matinee is saved', {}, [matinee], 'none'],
    ['nothing a year later', { date: '2028-02-20' }, [evening], 'none'],
    ['nothing without a date', { date: null }, [evening], 'none'],
    ['nothing for another title', { production_name: null, headliner: 'Rent' }, [evening], 'none'],
    ['nothing in another city', { venue_name: 'Orpheum', venue_city: 'San Francisco' }, [evening], 'none'],
    ['a question when it gives no time and there are two showings', { time: null }, [evening], 'ask evening'],
    ['a question when both showings are saved', { time: null }, [matinee, evening], 'ask matinee,evening'],
    ['a question when the time is half an hour off', { time: '18:30' }, [evening], 'ask evening'],
    ['a question when the venue is missing', { venue_name: null }, [evening], 'ask evening'],
    ['a question when the venue has another name', { venue_name: 'Main Stage' }, [evening], 'ask evening'],
    ['a question before giving a watch a date', {}, [undated], 'ask undated'],
    ['the dated one beside a watch with no date', {}, [undated, evening], 'evening'],
    ['a question when the saved ticket is for another seat', {}, [seated], 'ask seated'],
    ['a saved ticket for the same seat', { seat: 'row c, 4' }, [{ ...seated, seat: 'Row C 4' }], 'seated'],
    ['any day of a festival', { date: '2027-02-21' }, [festival], 'festival'],
    ['the act, whatever the tour is called', { headliner: 'comic a', production_name: null }, [comic], 'comic'],
    ['a question when two acts share a comedy festival', { headliner: 'Comic B', production_name: 'SF Comedy Fest' }, [comic], 'ask comic'],
    ['the act, beside another one under that name', { headliner: 'Comic B', production_name: 'SF Comedy Fest' }, [comic, { ...comic, id: 'b', headliners: ['Comic B'] }], 'b'],
    ['a concert whose venue is listed in another city', { headliner: 'Comic A', venue_city: 'Oakland' }, [comic], 'comic'],
    ['nothing for that act at another venue in another city', { headliner: 'Comic A', venue_name: 'Orpheum', venue_city: 'Oakland' }, [comic], 'none'],
    ['a question when two cities have a venue by that name', { venue_city: 'Chicago' }, [evening], 'ask evening'],
    ['one city under two names', { venue_city: 'NYC' }, [{ ...evening, venueCity: 'New York' }], 'evening'],
    ['nothing after a festival', { date: '2027-02-23' }, [festival], 'none'],
  ] as Array<[string, Partial<EmailImportTicket>, SavedShow[], string]>) {
    it(`finds ${name}`, () => assert.equal(verdict(t, ...saved), expected));
  }

  it('asks when two saved shows fit equally', () => {
    assert.equal(verdict({}, unlisted, { ...unlisted, id: 'copy' }), 'ask unlisted,copy');
  });
});

describe('names and times', () => {
  it('reads two spellings as one name', () => {
    assert.equal(nameKey('The Fox Theatre'), nameKey('fox theater'));
    assert.equal(nameKey('Beyoncé & Friends'), nameKey('BEYONCE and friends'));
    assert.notEqual(nameKey('The The'), nameKey(''));
  });

  it('takes only a real time of day', () => {
    assert.deepEqual(['19:30', '19:30:00', '7:30 PM', '24:00', null].map(cleanTime), ['19:30', '19:30', null, null, null]);
    assert.equal(fitTime('13:00', '19:00'), 'no');
  });
});

describe('ticketAdds', () => {
  const input = { seat: 'Row C 4', pricePaid: '48.00', ticketCount: 2 };
  it('fills a watched show and makes it ticketed', () => {
    assert.deepEqual(ticketAdds(evening, input), { ticketed: true, ...input });
  });
  it('leaves what is there alone', () => {
    const mine: SavedShow = { ...evening, state: 'ticketed', seat: 'Row D 9', pricePaid: '50.00', ticketCount: 3 };
    assert.deepEqual(ticketAdds(mine, input), {});
    assert.deepEqual(ticketAdds({ ...mine, pricePaid: null }, input), { pricePaid: '48.00' });
  });
});

describe('ticketStatus', () => {
  const status = (t: Partial<EmailImportTicket>, saved: SavedShow) => {
    const { duplicate, unsure } = ticketStatus({ ...ticket, ...t }, { seat: 'Row C 4', ticketCount: 1 }, [saved]);
    return { duplicate, unsure };
  };
  it('ticks what changes a show, and leaves the rest to the person', () => {
    assert.deepEqual(status({}, evening), { duplicate: false, unsure: false });
    assert.deepEqual(status({}, { ...evening, state: 'ticketed', seat: 'Row C 4' }), { duplicate: true, unsure: false });
    assert.deepEqual(status({ venue_name: 'Main Stage' }, evening), { duplicate: true, unsure: true });
    assert.deepEqual(status({}, { ...evening, date: null }), { duplicate: false, unsure: false });
    assert.deepEqual(status({}, matinee), { duplicate: false, unsure: false });
  });
});

describe('mergeTickets', () => {
  const rows = (...found: Array<Partial<EmailImportTicket>>) =>
    mergeTickets(found.map((t) => ({ ...ticket, ...t }))).map((t) => `${t.date} ${t.time} ${t.seat}`);

  it('joins the emails about one show and fills the gaps', () => {
    assert.deepEqual(rows({ seat: null, time: null }, { headliner: 'a lead actor' }), ['2027-02-20 19:00 Row C 4']);
  });

  it("keeps a day's two showings and another year's show apart", () => {
    assert.equal(rows({}, { time: '13:00' }, { date: '2026-02-20' }).length, 3);
  });

  it('adds a ticket that could be for either showing as a row of its own', () => {
    assert.equal(rows({}, { time: '13:00' }, { time: null }).length, 3);
    // Repeats still join the row that says exactly the same.
    assert.equal(rows({}, { time: '13:00' }, { time: null }, {}, {}, { time: null }).length, 3);
  });
});
