/**
 * Which saved show a ticket is for. Nothing here reads a database or guesses:
 * a ticket either fits one show, fits none, or is for the person to decide.
 *
 * The full date has to agree, year included. Two showings on one day are told
 * apart by their start times, and a watched show with no date is never given
 * one without asking.
 */

import type { EmailImportTicket } from '@showbook/db';

export interface SavedShow {
  id: string;
  state: 'watching' | 'ticketed' | 'past';
  /** Headliners and the production's name. */
  titles: string[];
  venueName: string | null;
  venueCity: string | null;
  date: string | null;
  /** A festival's last day. */
  endDate: string | null;
  /** The start on the venue's clock (HH:MM), when it is known. */
  time: string | null;
  /** The same production plays again that day. */
  twoThatDay: boolean;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
}

export type TicketMatch =
  | { kind: 'none' }
  | { kind: 'match'; show: SavedShow }
  | { kind: 'ask'; shows: SavedShow[] };

/** What an email said, as far as matching goes. */
export type TicketFacts = Pick<
  EmailImportTicket,
  'headliner' | 'production_name' | 'venue_name' | 'venue_city' | 'date' | 'time' | 'seat'
>;

type Fit = 'yes' | 'maybe' | 'no';

/** Doors and curtain are often mixed up, and they are less than this apart. */
const SAME_START_MINUTES = 90;

/** Two spellings of one name: case, accents, punctuation, "The", "Theatre". */
export function nameKey(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\btheatre\b/g, 'theater')
    .trim()
    .replace(/^the (?=\S)/, '');
}

/** HH:MM on a 24-hour clock, or null for anything else. */
export function cleanTime(value: string | null | undefined): string | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::\d{2})?$/.exec(value ?? '');
  return match ? `${match[1]}:${match[2]}` : null;
}

const minutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function fitTime(a: string | null, b: string | null): Fit {
  if (!a || !b) return 'maybe';
  if (a === b) return 'yes';
  return Math.abs(minutes(a) - minutes(b)) <= SAME_START_MINUTES ? 'maybe' : 'no';
}

const unknown = (key: string): boolean => key === '' || key.startsWith('unknown');

export function fitVenue(
  a: { name: string | null; city: string | null },
  b: { name: string | null; city: string | null },
): Fit {
  const [nameA, nameB, cityA, cityB] = [a.name, b.name, a.city, b.city].map(nameKey);
  const citiesDiffer = !unknown(cityA!) && !unknown(cityB!) && cityA !== cityB;
  if (unknown(nameA!) || unknown(nameB!)) return citiesDiffer ? 'no' : 'maybe';
  // The name alone: a city is often written two ways ("New York", "NYC").
  if (nameA === nameB) return 'yes';
  return citiesDiffer ? 'no' : 'maybe';
}

function fitsTitle(ticket: TicketFacts, show: SavedShow): boolean {
  const said = new Set([ticket.headliner, ticket.production_name].map(nameKey).filter(Boolean));
  return show.titles.some((title) => said.has(nameKey(title)));
}

function fit(ticket: TicketFacts, show: SavedShow): Fit {
  if (!ticket.date || !fitsTitle(ticket, show)) return 'no';
  const venue = fitVenue(
    { name: ticket.venue_name, city: ticket.venue_city },
    { name: show.venueName, city: show.venueCity },
  );
  if (venue === 'no') return 'no';
  if (!show.date) return show.state === 'watching' ? 'maybe' : 'no';
  if (ticket.date < show.date || ticket.date > (show.endDate ?? show.date)) return 'no';
  // A festival's gates and a ticket's entry time say nothing about which one.
  if (show.endDate) return venue;
  const ticketTime = cleanTime(ticket.time);
  const time = fitTime(ticketTime, show.time);
  if (time === 'no') return 'no';
  if (venue === 'maybe') return 'maybe';
  if (time === 'yes') return 'yes';
  // Close but not the same, or a day with two showings and no start given.
  if (ticketTime ? show.time : show.twoThatDay) return 'maybe';
  // Tickets to another seat may be for the day's other showing.
  const otherSeat =
    show.state !== 'watching' && show.seat && ticket.seat && nameKey(show.seat) !== nameKey(ticket.seat);
  return otherSeat ? 'maybe' : 'yes';
}

export function matchTicket(ticket: TicketFacts, saved: SavedShow[]): TicketMatch {
  const fits = saved.map((show) => ({ show, fit: fit(ticket, show) })).filter((f) => f.fit !== 'no');
  if (fits.length === 0) return { kind: 'none' };
  // With two showings saved, only a start that agrees exactly settles it.
  const time = cleanTime(ticket.time);
  const sure = fits.filter((f) => f.fit === 'yes');
  const exact = sure.filter((f) => time !== null && f.show.time === time);
  const only = exact.length === 1 ? exact[0] : sure.length === 1 && dated(fits).length === 1 ? sure[0] : null;
  if (only) return { kind: 'match', show: only.show };
  return { kind: 'ask', shows: fits.map((f) => f.show) };
}

/** A watch with no date doesn't make a show on the ticket's own day less sure. */
function dated(fits: Array<{ show: SavedShow }>): Array<{ show: SavedShow }> {
  return fits.filter((f) => f.show.date !== null);
}

/** What a ticket adds to a show. What is already there stays as it is. */
export function ticketAdds(
  show: SavedShow,
  ticket: { seat?: string; pricePaid?: string; ticketCount: number },
): { seat?: string; pricePaid?: string; ticketCount?: number; ticketed?: true } {
  // The count starts at one, so it only means something next to a seat or price.
  const untouched = !show.seat && !show.pricePaid && show.ticketCount === 1;
  return {
    ...(show.state === 'watching' && { ticketed: true as const }),
    ...(!show.seat && ticket.seat && { seat: ticket.seat }),
    ...(!show.pricePaid && ticket.pricePaid && { pricePaid: ticket.pricePaid }),
    ...(untouched && ticket.ticketCount > 1 && { ticketCount: ticket.ticketCount }),
  };
}

/**
 * Two emails about one show (the order confirmation, then "your tickets are
 * ready") should be one row to review. Same artist, the same full date, and
 * neither the venue nor the start says otherwise: next year's show and the
 * day's other showing stay apart. When one of them has no date, the venue has
 * to match, so an undated ticket does not swallow every later show by the
 * same artist.
 */
export function isSameShow(a: EmailImportTicket, b: EmailImportTicket): boolean {
  if (nameKey(a.headliner) !== nameKey(b.headliner)) return false;
  if (fitTime(cleanTime(a.time), cleanTime(b.time)) === 'no') return false;
  const venue = fitVenue(
    { name: a.venue_name, city: a.venue_city },
    { name: b.venue_name, city: b.venue_city },
  );
  return a.date && b.date ? a.date === b.date && venue !== 'no' : venue === 'yes';
}

/** Fill the gaps in `target` from `source`; never overwrites a value. */
export function mergeTicket<T extends EmailImportTicket>(target: T, source: T): T {
  return {
    ...target,
    production_name: target.production_name ?? source.production_name,
    venue_name: target.venue_name ?? source.venue_name,
    venue_city: target.venue_city ?? source.venue_city,
    venue_state: target.venue_state ?? source.venue_state,
    date: target.date ?? source.date,
    ...((target.time ?? source.time) && { time: target.time ?? source.time }),
    seat: target.seat ?? source.seat,
    price: target.price ?? source.price,
    ticket_count: target.ticket_count ?? source.ticket_count,
    kind_hint: target.kind_hint ?? source.kind_hint,
  };
}

/** One row for each show in what a mailbox scan found. */
export function mergeTickets<T extends EmailImportTicket>(found: T[]): T[] {
  const merged: T[] = [];
  for (const ticket of found) {
    // Two that fit are a day's two showings, and this one doesn't say which.
    const twins = merged.flatMap((other, i) => (isSameShow(other, ticket) ? [i] : []));
    if (twins.length === 1) merged[twins[0]!] = mergeTicket(merged[twins[0]!]!, ticket);
    else merged.push(ticket);
  }
  return merged;
}
