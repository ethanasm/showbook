/**
 * Which saved show a ticket is for. Nothing here reads a database or guesses:
 * a ticket either fits one show, fits none, or is for the person to decide.
 *
 * The full date has to agree, year included. Two showings on one day are told
 * apart by their start times, and a watched show with no date is never given
 * one without asking.
 */

import type { EmailImportTicket, shows } from '@showbook/db';

export interface SavedShow {
  id: string;
  state: 'watching' | 'ticketed' | 'past';
  kind: (typeof shows.$inferSelect)['kind'];
  headliners: string[];
  production: string | null;
  venueName: string | null;
  venueCity: string | null;
  date: string | null;
  /** A festival's last day. Nothing else has one. */
  endDate: string | null;
  /** The start on the venue's clock (HH:MM), when it is known. */
  time: string | null;
  /** The same production plays again that day. */
  twoThatDay: boolean;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  /** Its seat came from a Wallet pass, which doesn't say how many were bought. */
  countUnsaid?: boolean;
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

interface SeatParts {
  section: string;
  row: string;
  seats: string[];
  /** All of it, for a seat that doesn't say what its words are. */
  words: string;
  labelled: boolean;
}

function seatParts(seat: string): SeatParts {
  const parts = { section: [] as string[], row: [] as string[], seats: [] as string[] };
  let at: keyof typeof parts = 'section';
  let labelled = false;
  // "(2 tickets)" is no seat.
  for (const word of nameKey(seat.replace(/\([^)]*\)/g, ' ').replace(/\d+ tickets?\b/gi, ' ')).split(' ')) {
    const label = /^(sec|sect|section)$/.test(word) ? 'section' : word === 'row' ? 'row' : /^seats?$/.test(word) ? 'seats' : null;
    if (label) {
      at = label;
      labelled ||= label !== 'section';
      continue;
    }
    parts[at].push(word);
    // A row is one word: in "Row C 4" the 4 is the seat.
    if (at === 'row') at = 'seats';
  }
  const { section, row, seats } = parts;
  return { section: section.join(' '), row: row.join(' '), seats, words: [...section, ...row, ...seats].join(' '), labelled };
}

/**
 * Whether two sources mean the same seat: "SEC Orchestra · ROW C · SEAT 4" on a
 * pass is "Orchestra, Row C, Seat 4" on a receipt, and one of its "Seats 4, 5".
 */
export function seatsAgree(a: string, b: string): boolean {
  const [x, y] = [seatParts(a), seatParts(b)];
  if (!x.labelled || !y.labelled) return x.words === y.words;
  if (x.section !== y.section || x.row !== y.row || Boolean(x.seats.length) !== Boolean(y.seats.length)) return false;
  return x.seats.every((seat) => y.seats.includes(seat)) || y.seats.every((seat) => x.seats.includes(seat));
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

/** The short forms of a city that ticket emails use. */
const CITIES: Record<string, string> = {
  nyc: 'new york',
  'new york city': 'new york',
  sf: 'san francisco',
  la: 'los angeles',
};

function cityKey(value: string | null): string {
  const key = nameKey(value).replace(/^st (?=\S)/, 'saint ');
  return CITIES[key] ?? key;
}

const unknown = (key: string): boolean => key === '' || key.startsWith('unknown');

export function fitVenue(
  a: { name: string | null; city: string | null },
  b: { name: string | null; city: string | null },
): Fit {
  const [nameA, nameB] = [nameKey(a.name), nameKey(b.name)];
  const [cityA, cityB] = [cityKey(a.city), cityKey(b.city)];
  const citiesDiffer = !unknown(cityA) && !unknown(cityB) && cityA !== cityB;
  if (unknown(nameA) || unknown(nameB)) return citiesDiffer ? 'no' : 'maybe';
  // Two cities can each have an Orpheum, or call one place theirs.
  if (nameA === nameB) return citiesDiffer ? 'maybe' : 'yes';
  return citiesDiffer ? 'no' : 'maybe';
}

function fitTitle(ticket: TicketFacts, show: SavedShow): Fit {
  const said = [ticket.headliner, ticket.production_name].map(nameKey).filter(Boolean);
  const named = (names: Array<string | null>) => names.some((name) => said.includes(nameKey(name)));
  if (!named([...show.headliners, show.production])) return 'no';
  // A play or a festival goes by its own name, whoever is in it. Two acts can
  // share a tour's or a comedy festival's name, so there the act decides.
  return !byAct(show) || actIn(ticket, show) ? 'yes' : 'maybe';
}

const byAct = (show: SavedShow): boolean =>
  (show.kind === 'concert' || show.kind === 'comedy') && show.headliners.length > 0;

const actIn = (ticket: TicketFacts, show: SavedShow): boolean =>
  show.headliners.some((name) => nameKey(name) === nameKey(ticket.headliner));

function fit(ticket: TicketFacts, show: SavedShow): Fit {
  const title = fitTitle(ticket, show);
  // An act plays one city a night, so a venue by the same name is the same one
  // even if the two call the city something else ("Brooklyn", "New York").
  const cities = !(byAct(show) && actIn(ticket, show) && nameKey(ticket.venue_name) === nameKey(show.venueName));
  const venue = fitVenue(
    { name: ticket.venue_name, city: cities ? ticket.venue_city : null },
    { name: show.venueName, city: cities ? show.venueCity : null },
  );
  if (!ticket.date || title === 'no' || venue === 'no') return 'no';
  const place = title === 'yes' ? venue : 'maybe';
  if (!show.date) return show.state === 'watching' ? 'maybe' : 'no';
  if (ticket.date < show.date || ticket.date > (show.endDate ?? show.date)) return 'no';
  // A festival's gates and a ticket's entry time say nothing about which one.
  if (show.endDate) return place;
  const ticketTime = cleanTime(ticket.time);
  const time = fitTime(ticketTime, show.time);
  if (time === 'no') return 'no';
  if (place === 'maybe') return 'maybe';
  if (time === 'yes') return 'yes';
  // Close but not the same, or a day with two showings and no start given.
  if (ticketTime ? show.time : show.twoThatDay) return 'maybe';
  // Tickets to another seat may be for the day's other showing.
  const otherSeat =
    show.state !== 'watching' && show.seat && ticket.seat && !seatsAgree(show.seat, ticket.seat);
  return otherSeat ? 'maybe' : 'yes';
}

export function matchTicket(ticket: TicketFacts, saved: SavedShow[]): TicketMatch {
  const all = saved.map((show) => ({ show, fit: fit(ticket, show) })).filter((f) => f.fit !== 'no');
  // Another act that only shares the tour's or festival's name is no rival.
  const named = all.filter((f) => fitTitle(ticket, f.show) === 'yes');
  const fits = named.length > 0 ? named : all;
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
  // The count starts at one, so it only means something next to a seat or price,
  // and next to a Wallet pass's seat it still wasn't said.
  const untouched = (!show.seat || show.countUnsaid) && !show.pricePaid && show.ticketCount === 1;
  return {
    ...(show.state === 'watching' && { ticketed: true as const }),
    ...(!show.seat && ticket.seat && { seat: ticket.seat }),
    ...(!show.pricePaid && ticket.pricePaid && { pricePaid: ticket.pricePaid }),
    ...(untouched && ticket.ticketCount > 1 && { ticketCount: ticket.ticketCount }),
  };
}

/** How a review list shows a ticket. */
export interface TicketStatus {
  match: TicketMatch;
  /** Not ticked: it would change nothing, or `unsure`. Older phone apps read only this. */
  duplicate: boolean;
  /** It may be for a show already saved for that day, so the person ticks it. */
  unsure: boolean;
}

export function ticketStatus(
  ticket: TicketFacts,
  adds: Parameters<typeof ticketAdds>[1],
  saved: SavedShow[],
  match = matchTicket(ticket, saved),
): TicketStatus {
  const unsure = match.kind === 'ask' && match.shows.some((show) => show.date !== null);
  const same = match.kind === 'match' && Object.keys(ticketAdds(match.show, adds)).length === 0;
  return { match, unsure, duplicate: same || unsure };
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

/**
 * The ticket already in `others` for the same show, or -1. Two that fit are a
 * day's two showings: the one with the same day and start is it, and a ticket
 * that gives no start joins only another that gives none.
 */
export function twinOf(ticket: EmailImportTicket, others: EmailImportTicket[]): number {
  const fits = others.flatMap((other, i) => (isSameShow(other, ticket) ? [i] : []));
  const exact = fits.filter(
    (i) => others[i]!.date === ticket.date && cleanTime(others[i]!.time) === cleanTime(ticket.time),
  );
  return fits.length === 1 ? fits[0]! : exact.length === 1 ? exact[0]! : -1;
}

/** One row for each show in what a mailbox scan found. */
export function mergeTickets<T extends EmailImportTicket>(found: T[]): T[] {
  const merged: T[] = [];
  for (const ticket of found) {
    const twin = twinOf(ticket, merged);
    if (twin === -1) merged.push(ticket);
    else merged[twin] = mergeTicket(merged[twin]!, ticket);
  }
  return merged;
}
