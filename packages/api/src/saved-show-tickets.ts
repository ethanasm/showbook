/**
 * Putting a ticket on a show the person already has. Which show it is for is
 * decided in `ticket-match.ts`. Used by forwarded mail and the Gmail import.
 */

import { and, eq, exists, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { performances, performers, showPerformers, shows, venues, type Database } from '@showbook/db';
import { extendPass } from './show-pass';
import { cleanTime, ticketAdds, type SavedShow } from './ticket-match';

/** The part of a `shows.create` input that a ticket can add. */
export interface TicketInput {
  date: string;
  seat?: string;
  pricePaid?: string;
  ticketCount: number;
  sourceRefs?: unknown;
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
      productionName: shows.productionName,
      headliner: performers.name,
      venueName: venues.name,
      venueCity: venues.city,
      date: shows.date,
      endDate: shows.endDate,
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
          and(lte(shows.date, sorted.at(-1)!), gte(shows.endDate, sorted[0]!)),
          and(isNull(shows.date), eq(shows.state, 'watching')),
        ),
      ),
    );

  const byId = new Map<string, SavedShow>();
  for (const { headliner, productionName, performanceTime, sourceRefs, ...row } of rows) {
    const show: SavedShow = byId.get(row.id) ?? {
      ...row,
      time: cleanTime(performanceTime ?? (sourceRefs as { startTime?: string } | null)?.startTime),
      titles: productionName ? [productionName] : [],
    };
    if (headliner) show.titles.push(headliner);
    byId.set(row.id, show);
  }
  return [...byId.values()];
}

/**
 * Put a ticket on a show that is already saved. A watched show becomes
 * ticketed and keeps its id, notes and photos; a show that isn't watched any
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
  const [updated] = await db
    .update(shows)
    .set({
      state: sql`CASE WHEN ${shows.state} = 'watching' THEN 'ticketed'::state ELSE ${shows.state} END`,
      date: sql`coalesce(${shows.date}, ${input.date}::date)`,
      seat: sql`coalesce(nullif(${shows.seat}, ''), ${adds.seat ?? null})`,
      pricePaid: sql`coalesce(${shows.pricePaid}, ${adds.pricePaid ?? null}::numeric)`,
      ...(adds.ticketCount && {
        ticketCount: sql`CASE WHEN ${shows.ticketCount} = 1 THEN ${adds.ticketCount}::int ELSE ${shows.ticketCount} END`,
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
