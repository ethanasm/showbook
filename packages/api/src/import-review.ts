/**
 * What a person is asked about one ticket, from a forwarded email or a Wallet
 * pass, before it is added. It only reads. `importTickets` and `wallet.save` do
 * the adding: they review the ticket once more and refuse when the answer is
 * no longer the one the person saw (`seen`).
 */

import { createHash } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { and, count, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import {
  announcements,
  emailImports,
  performances,
  saleReminders,
  shows,
  venues,
  type Database,
  type EmailImportTicket,
} from '@showbook/db';
import { InputMaxLength, isRealCalendarDate, TICKET_COUNT_MAX, TICKET_COUNT_MIN } from '@showbook/shared';
import { savedShows, ticketValues } from './saved-show-tickets';
import { cleanTime, fitVenue, matchTicket, nameKey, seatsAgree, ticketAdds, type SavedShow, type TicketMatch } from './ticket-match';

/** What the person filled in or changed during the review. It wins over the email. */
export const ticketEditsSchema = z.object({
  date: z.string().refine(isRealCalendarDate).optional(),
  /** Empty: not known. */
  time: z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d)?$/).optional(),
  seat: z.string().max(InputMaxLength.seat).optional(),
  /** Empty: not known. */
  price: z.string().regex(/^(\d{1,8}(\.\d{1,2})?)?$/).optional(),
  ticketCount: z.number().int().min(TICKET_COUNT_MIN).max(TICKET_COUNT_MAX).optional(),
});
export type TicketEdits = z.infer<typeof ticketEditsSchema>;

export function applyEdits(ticket: EmailImportTicket, edits: TicketEdits | undefined): EmailImportTicket {
  return {
    ...ticket,
    // A day a model made up ("2027-02-31") is no day.
    date: edits?.date ?? (ticket.date && isRealCalendarDate(ticket.date) ? ticket.date : null),
    time: edits?.time === undefined ? cleanTime(ticket.time) : edits.time || null,
    seat: edits?.seat === undefined ? ticket.seat : edits.seat.trim() || null,
    price: edits?.price === undefined ? ticket.price : edits.price || null,
    ticket_count: edits?.ticketCount ?? ticket.ticket_count,
  };
}

/**
 * - `date`: the email gave no day.
 * - `time`: it gave a day with more than one showing, but no start.
 * - `which`: it could be for more than one saved show, or isn't certainly for the one:
 *   with two showings listed, a saved show whose start isn't known could be either.
 * - `watch`: it is for a show the person watches, which becomes ticketed.
 * - `adds`: that show has its ticket, and this fills a gap in it, such as the price.
 * - `differs`: that show has its ticket, with another seat, price or count. A gap is still filled.
 * - `same`: nothing in it is new.
 * - `new`: no saved show is for it.
 */
export type ReviewStep = 'date' | 'time' | 'which' | 'watch' | 'adds' | 'differs' | 'same' | 'new';

export interface ReviewShow {
  id: string;
  state: SavedShow['state'];
  kind: SavedShow['kind'];
  title: string;
  venueName: string | null;
  venueCity: string | null;
  timeZone: string | null;
  date: string | null;
  time: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
  notes: string | null;
  /** A reminder that the tickets go on sale, which a ticket makes pointless. */
  saleReminder: boolean;
}

interface Listing {
  /** Earliest first. */
  times: { time: string; timeZone: string | null }[];
  /** Null where the listings disagree or don't say. */
  kind: EmailImportTicket['kind_hint'];
  venue: { name: string; city: string; stateRegion: string | null } | null;
}

/** The one thing they all say, or null. */
function agreed<T>(values: T[], key: (value: T) => string): T | null {
  return new Set(values.map(key)).size === 1 ? values[0]! : null;
}

/** A venue can be in our table twice, with and without its region. */
export const agreedPlace = (places: NonNullable<Listing['venue']>[]): Listing['venue'] =>
  agreed(
    [...places].sort((a, b) => Number(!a.stateRegion) - Number(!b.stateRegion)),
    ({ name, city }) => `${name}\n${city}`.toLowerCase(),
  );

/** What is listed for this ticket's show on its day. */
export async function listingOf(db: Database, ticket: EmailImportTicket): Promise<Listing> {
  if (!ticket.date) return { times: [], kind: null, venue: null };
  const said = [ticket.headliner, ticket.production_name].map(nameKey).filter(Boolean);
  const rows = await db
    .select({
      time: performances.localTime,
      timeZone: performances.timeZone,
      kind: announcements.kind,
      headliner: announcements.headliner,
      production: announcements.productionName,
      venue: venues.name,
      city: venues.city,
      stateRegion: venues.stateRegion,
    })
    .from(performances)
    .innerJoin(announcements, eq(announcements.id, performances.announcementId))
    .innerJoin(venues, eq(venues.id, performances.venueId))
    .where(and(eq(performances.localDate, ticket.date), ne(performances.status, 'cancelled')));
  const times = new Map<string, string | null>();
  const kinds: NonNullable<Listing['kind']>[] = [];
  const places: NonNullable<Listing['venue']>[] = [];
  for (const row of rows) {
    const time = cleanTime(row.time);
    const named = [row.headliner, row.production].some((name) => said.includes(nameKey(name)));
    const there = fitVenue({ name: row.venue, city: row.city }, { name: ticket.venue_name, city: ticket.venue_city });
    if (!named || there !== 'yes') continue;
    if (row.kind !== 'unknown' && row.kind !== 'film') kinds.push(row.kind);
    places.push({ name: row.venue, city: row.city, stateRegion: row.stateRegion });
    if (time) times.set(time, row.timeZone);
  }
  return { times: [...times].map(([time, timeZone]) => ({ time, timeZone })).sort((a, b) => a.time.localeCompare(b.time)), kind: agreed(kinds, String), venue: agreedPlace(places) };
}

/**
 * `matchTicket`, except that it also asks when two showings are listed and
 * nothing says which one the saved show is.
 */
export async function matchOrAsk(
  db: Database,
  ticket: EmailImportTicket,
  saved: SavedShow[],
  times?: { time: string }[],
): Promise<TicketMatch> {
  const match = matchTicket(ticket, saved);
  if (match.kind !== 'match' || match.show.time || match.show.endDate) return match;
  return (times ?? (await listingOf(db, ticket)).times).length > 1 ? { kind: 'ask', shows: [match.show] } : match;
}

export async function showDetails(db: Database, saved: SavedShow[]): Promise<ReviewShow[]> {
  if (saved.length === 0) return [];
  const ids = saved.map((s) => s.id);
  const [rows, reminders] = await Promise.all([
    db
      .select({ id: shows.id, notes: shows.notes, timeZone: venues.timeZone })
      .from(shows)
      .innerJoin(venues, eq(venues.id, shows.venueId))
      .where(inArray(shows.id, ids)),
    db
      .select({ showId: saleReminders.showId, n: count() })
      .from(saleReminders)
      .where(inArray(saleReminders.showId, ids))
      .groupBy(saleReminders.showId),
  ]);
  return saved.map((show) => {
    const row = rows.find((r) => r.id === show.id);
    return {
      id: show.id,
      state: show.state,
      kind: show.kind,
      title: show.production ?? show.headliners[0] ?? 'Your show',
      venueName: show.venueName,
      venueCity: show.venueCity,
      timeZone: row?.timeZone ?? null,
      date: show.date,
      time: show.time,
      seat: show.seat,
      pricePaid: show.pricePaid,
      ticketCount: show.ticketCount,
      notes: row?.notes ?? null,
      saleReminder: reminders.some((r) => r.showId === show.id),
    };
  });
}

/** Whether the email says something that the saved show will not take over. */
function differs(show: SavedShow, values: ReturnType<typeof ticketValues>, saidCount: boolean): boolean {
  return (
    Boolean(show.seat && values.seat && !seatsAgree(show.seat, values.seat)) ||
    Boolean(show.pricePaid && values.pricePaid && Number(show.pricePaid) !== Number(values.pricePaid)) ||
    (saidCount && show.ticketCount !== values.ticketCount && !ticketAdds(show, values).ticketCount)
  );
}

/** One forwarded ticket. `choice` is the saved show the person says it is for, or `new`. One that doesn't fit any more is asked again. */
export async function reviewTicket(db: Database, userId: string, id: string, edits?: TicketEdits, choice?: string) {
  const [row] = await db
    .select({
      status: emailImports.status,
      ticket: emailImports.ticket,
      receivedAt: emailImports.receivedAt,
      showId: emailImports.showId,
    })
    .from(emailImports)
    .where(and(eq(emailImports.id, id), eq(emailImports.userId, userId)));
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'That ticket is not here any more.' });
  // Added or dismissed meanwhile, here or on another device.
  if (row.status !== 'pending' || !row.ticket) return { open: false as const, status: row.status, showId: row.showId };

  return { open: true as const, id, receivedAt: row.receivedAt, ...(await reviewOf(db, userId, applyEdits(row.ticket, edits), choice)) };
}

/** What adding this ticket, corrections included, would do. */
export async function reviewOf(db: Database, userId: string, ticket: EmailImportTicket, choice?: string) {
  const values = ticketValues(ticket);
  const saved = await savedShows(db, userId, ticket.date ? [ticket.date] : []);
  const { times } = await listingOf(db, ticket);
  const match = await matchOrAsk(db, ticket, saved, times);
  const possible = match.kind === 'match' ? [match.show] : match.kind === 'ask' ? match.shows : [];
  const chosen = possible.find((show) => show.id === choice);
  const target = chosen ?? (match.kind === 'match' ? match.show : null);
  const fits = choice === 'new' ? [] : target ? [target] : possible;
  // The day's other showing, when the person has it saved: it stays as it is.
  const title = (show: SavedShow) => [show.production, ...show.headliners].map(nameKey);
  const others = saved.filter(
    (show) =>
      show.date !== null &&
      !fits.includes(show) &&
      title(show).some((name) => name && [ticket.headliner, ticket.production_name].map(nameKey).includes(name)),
  );

  const adds = target ? ticketAdds(target, values) : {};
  const conflicts = target !== null && differs(target, values, ticket.ticket_count !== null);
  let step: ReviewStep;
  if (!ticket.date) step = 'date';
  else if (!ticket.time && times.length > 1) step = 'time';
  else if (fits.length === 0) step = 'new';
  else if (!target) step = 'which';
  else if (target.state === 'watching') step = 'watch';
  else if (conflicts) step = 'differs';
  else step = Object.keys(adds).length > 0 ? 'adds' : 'same';

  const settled = fits.length > 0 && step !== 'time' && step !== 'which' ? target : null;
  /** The ticket as it will be saved: what the show has already stays. */
  const result = {
    seat: settled?.seat || values.seat || null,
    price: settled?.pricePaid ?? values.pricePaid ?? null,
    ticketCount: settled ? (adds.ticketCount ?? settled.ticketCount) : values.ticketCount,
  };
  const facts = [step, ticket, result, fits.map((s) => [s.id, s.state, s.date, s.time, s.seat, s.pricePaid, s.ticketCount])];

  return {
    step,
    /** Stands for all of this. Sent back with the save, it proves the person saw what is about to happen. */
    seen: createHash('sha256').update(JSON.stringify(facts)).digest('base64url').slice(0, 24),
    result,
    adds: settled ? { seat: adds.seat, price: adds.pricePaid, ticketCount: adds.ticketCount } : {},
    /** The email says something else than what stays. */
    conflicts: settled !== null && conflicts,
    ticket: {
      title: ticket.production_name ?? ticket.headliner,
      kind: ticket.kind_hint,
      venueName: ticket.venue_name,
      venueCity: [ticket.venue_city, ticket.venue_state].filter(Boolean).join(', ') || null,
      date: ticket.date,
      time: ticket.time ?? null,
      seat: values.seat ?? null,
      price: values.pricePaid ?? null,
      /** Null: the email didn't say. */
      ticketCount: ticket.ticket_count,
    },
    times,
    /** The show it is for (`watch`, `adds`, `differs`, `same`), or the ones to choose from (`which`, `time`). */
    shows: await showDetails(db, fits),
    others: await showDetails(db, others),
  };
}
