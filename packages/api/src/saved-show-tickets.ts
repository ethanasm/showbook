/**
 * Putting a ticket on a show the person already has. Which show it is for is
 * decided in `ticket-match.ts`. Used by forwarded mail, the Gmail import and Wallet
 * passes.
 */

import { and, eq, exists, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  performances,
  performers,
  showPerformers,
  shows,
  venues,
  type Database,
  type EmailImportTicket,
} from '@showbook/db';
import { cleanImportedPrice, InputMaxLength, isRealCalendarDate } from '@showbook/shared';
import { extendPass } from './show-pass';
import { deriveShowState } from './show-state';
import { cleanTime, ticketAdds, ticketStatus, type SavedShow } from './ticket-match';

/** The part of a `shows.create` input that a ticket can add. */
export interface TicketInput {
  date: string;
  seat?: string;
  pricePaid?: string;
  ticketCount: number;
  /** Typed in the form a Wallet pass opens. */
  notes?: string;
  sourceRefs?: unknown;
  /** The client's calendar day, as in `shows.create`. */
  clientToday?: string;
}

/** A ticket's own values, clamped to what `shows.create` takes, since a model wrote them. */
export function ticketValues(ticket: Pick<EmailImportTicket, 'seat' | 'price' | 'ticket_count'>) {
  return {
    seat: ticket.seat?.slice(0, InputMaxLength.seat) ?? undefined,
    // A decimal column: "$1,095.00" becomes "1095.00", prose becomes nothing.
    pricePaid: cleanImportedPrice(ticket.price) || undefined,
    ticketCount:
      Number.isInteger(ticket.ticket_count) && (ticket.ticket_count ?? 0) > 0 ? (ticket.ticket_count as number) : 1,
  };
}

/** The user's shows that a ticket for one of these days could be for. */
export async function savedShows(db: Database, userId: string, dates: string[]): Promise<SavedShow[]> {
  if (dates.length === 0) return [];
  const sorted = [...dates].sort();
  const other = alias(performances, 'other');
  const rows = await db
    .select({
      id: shows.id,
      state: shows.state,
      kind: shows.kind,
      productionName: shows.productionName,
      headliner: performers.name,
      venueName: venues.name,
      venueCity: venues.city,
      date: shows.date,
      // An older show can still have one from when it was something else.
      endDate: sql<string | null>`CASE WHEN ${shows.kind} = 'festival' THEN ${shows.endDate} END`,
      performanceTime: performances.localTime,
      twoThatDay: exists(
        db
          .select({ id: other.id })
          .from(other)
          .where(
            and(
              eq(other.announcementId, performances.announcementId),
              eq(other.localDate, performances.localDate),
              ne(other.id, performances.id),
            ),
          ),
      ).mapWith(Boolean),
      sourceRefs: shows.sourceRefs,
      seat: shows.seat,
      pricePaid: shows.pricePaid,
      ticketCount: shows.ticketCount,
    })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(performances, eq(performances.id, shows.performanceId))
    .leftJoin(
      showPerformers,
      and(eq(showPerformers.showId, shows.id), eq(showPerformers.role, 'headliner')),
    )
    .leftJoin(performers, eq(performers.id, showPerformers.performerId))
    .where(
      and(
        eq(shows.userId, userId),
        or(
          inArray(shows.date, dates),
          and(eq(shows.kind, 'festival'), lte(shows.date, sorted.at(-1)!), gte(shows.endDate, sorted[0]!)),
          and(isNull(shows.date), eq(shows.state, 'watching')),
        ),
      ),
    );

  const byId = new Map<string, SavedShow>();
  for (const { headliner, productionName, performanceTime, sourceRefs, ...row } of rows) {
    const show: SavedShow = byId.get(row.id) ?? {
      ...row,
      time: cleanTime(performanceTime ?? (sourceRefs as { startTime?: string } | null)?.startTime),
      production: productionName,
      headliners: [],
    };
    if (headliner) show.headliners.push(headliner);
    byId.set(row.id, show);
  }
  return [...byId.values()];
}

/** Tells a review list which of these tickets are for shows already saved. */
export async function markSaved<T extends EmailImportTicket>(
  db: Database,
  userId: string,
  tickets: T[],
): Promise<Array<T & { duplicate?: boolean; unsure?: boolean }>> {
  const saved = await savedShows(db, userId, [...new Set(tickets.flatMap((t) => (t.date && isRealCalendarDate(t.date) ? [t.date] : [])))]);
  return tickets.map((ticket) => {
    // Without a date there is nothing to compare until the person types one.
    if (!ticket.date || !isRealCalendarDate(ticket.date)) return ticket;
    const { duplicate, unsure } = ticketStatus(ticket, ticketValues(ticket), saved);
    return { ...ticket, duplicate, unsure };
  });
}

/**
 * Put a ticket on a show that is already saved. A watched show becomes
 * ticketed, or past if its night is over, and keeps its id, notes and photos; a show that isn't watched any
 * more never goes back. Gaps are filled in the UPDATE itself, so a value the
 * person typed meanwhile wins.
 */
export async function addToSavedShow(
  db: Database,
  userId: string,
  show: SavedShow,
  input: TicketInput,
): Promise<boolean> {
  const adds = ticketAdds(show, input);
  const notes = input.notes?.trim() || null;
  const state = deriveShowState({
    date: show.date ?? input.date,
    endDate: show.endDate,
    hasTickets: true,
    clientToday: input.clientToday,
  });
  const [updated] = await db
    .update(shows)
    .set({
      state: sql`CASE WHEN ${shows.state} = 'watching' THEN ${state}::state ELSE ${shows.state} END`,
      date: sql`coalesce(${shows.date}, ${input.date}::date)`,
      seat: sql`coalesce(nullif(${shows.seat}, ''), ${adds.seat ?? null})`,
      pricePaid: sql`coalesce(${shows.pricePaid}, ${adds.pricePaid ?? null}::numeric)`,
      ...(adds.ticketCount && {
        ticketCount: sql`CASE WHEN ${shows.ticketCount} = 1 THEN ${adds.ticketCount}::int ELSE ${shows.ticketCount} END`,
      }),
      // Added below what is there, once however often this is sent.
      ...(notes && {
        notes: sql`CASE
          WHEN coalesce(${shows.notes}, '') = '' THEN ${notes}::text
          WHEN strpos(${shows.notes}, ${notes}::text) > 0 THEN ${shows.notes}
          ELSE ${shows.notes} || E'\\n\\n' || ${notes}::text END`,
      }),
      // What the show came from first stays: the Wallet import reads it.
      sourceRefs: sql`${JSON.stringify(input.sourceRefs)}::jsonb || coalesce(${shows.sourceRefs}, '{}'::jsonb)`,
      updatedAt: new Date(),
    })
    .where(and(eq(shows.id, show.id), eq(shows.userId, userId)))
    .returning({ id: shows.id });
  if (!updated) return false;
  await extendPass(db, userId, show.id);
  return true;
}
