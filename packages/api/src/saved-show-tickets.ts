/**
 * Putting a ticket on a show the person already has. Which show it is for is
 * decided in `ticket-match.ts`. Used by forwarded mail, the Gmail import and Wallet
 * passes.
 */

import { and, eq, exists, gte, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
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
import { awaitsDate } from './schedule/night';
import { deriveShowState } from './show-state';
import { cleanTime, ticketAdds, ticketStatus, type SavedShow } from './ticket-match';

/** The part of a `shows.create` input that a ticket can add. */
export interface TicketInput {
  date: string;
  seat?: string;
  pricePaid?: string;
  ticketCount: number;
  /** What the person said to "Got tickets?". A ticket by itself means yes. */
  hasTickets?: boolean;
  /** These, and a lineup, come from the form a Wallet pass opens. */
  notes?: string;
  tourName?: string;
  endDate?: string;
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

/** What makes a Wallet pass that pass: two issuers can use one serial number. Older imports may lack the type. */
export interface PassId {
  serialNumber: string;
  passTypeIdentifier?: string | null;
}

/** The shows a Wallet pass is on. An order for two is two passes on one show. */
export function hasPass({ serialNumber, passTypeIdentifier }: PassId): SQL {
  const type = passTypeIdentifier || null;
  return sql`EXISTS (
    SELECT 1 FROM jsonb_array_elements(
      jsonb_build_array(${shows.sourceRefs}->'wallet') || coalesce(${shows.sourceRefs}->'walletPasses', '[]'::jsonb)
    ) pass
    WHERE pass->>'serialNumber' = ${serialNumber}::text
      AND coalesce(pass->>'passTypeIdentifier', ${type}::text, '') = coalesce(${type}::text, pass->>'passTypeIdentifier', ''))`;
}

interface TicketRefs {
  wallet?: { serialNumber?: unknown; passTypeIdentifier?: unknown };
  /** The passes after the first. */
  walletPasses?: PassId[];
  /** The ticket says nothing about how many there are. False when the person said. */
  countUnsaid?: boolean;
  startTime?: string;
}

/** The pass a ticket came from. */
export function passOf(sourceRefs: unknown): PassId | null {
  const { serialNumber, passTypeIdentifier } = (sourceRefs as TicketRefs | null)?.wallet ?? {};
  if (typeof serialNumber !== 'string' || !serialNumber) return null;
  return { serialNumber, passTypeIdentifier: typeof passTypeIdentifier === 'string' ? passTypeIdentifier : null };
}

/** The user's shows that a ticket for one of these days could be for. */
export const savedShows = async (db: Database, userId: string, dates: string[]): Promise<SavedShow[]> =>
  dates.length === 0 ? [] : loadSaved(db, userId, onDays(dates));

/** The show this very pass is on, whatever day it has by now. */
export async function showWithPass(db: Database, userId: string, pass: PassId): Promise<SavedShow | null> {
  return (await loadSaved(db, userId, hasPass(pass)))[0] ?? null;
}

function onDays(dates: string[]) {
  const sorted = [...dates].sort();
  return or(
    inArray(shows.date, dates),
    and(eq(shows.kind, 'festival'), lte(shows.date, sorted.at(-1)!), gte(shows.endDate, sorted[0]!)),
    and(isNull(shows.date), eq(shows.state, 'watching')),
  );
}

async function loadSaved(db: Database, userId: string, which: SQL | undefined): Promise<SavedShow[]> {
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
              or(
                eq(other.announcementId, performances.announcementId),
                // Once a listing is out of Discover nothing says which
                // production it was, so any other one there that day counts.
                and(
                  isNull(performances.announcementId),
                  isNull(other.announcementId),
                  eq(other.source, performances.source),
                  eq(other.venueId, performances.venueId),
                ),
              ),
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
    .where(and(eq(shows.userId, userId), which))
    .orderBy(shows.createdAt);

  const byId = new Map<string, SavedShow>();
  for (const { headliner, productionName, performanceTime, sourceRefs, ...row } of rows) {
    const show: SavedShow = byId.get(row.id) ?? {
      ...row,
      time: cleanTime(performanceTime ?? (sourceRefs as { startTime?: string } | null)?.startTime),
      production: productionName,
      headliners: [],
      countUnsaid: (sourceRefs as TicketRefs | null)?.countUnsaid === true,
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

/** An act or cast member named in the form, found or made already. */
export interface LineupAct {
  performerId: string;
  role: 'headliner' | 'support' | 'cast';
  characterName?: string;
}

/**
 * Put a ticket on a show that is already saved. A watched show becomes
 * ticketed, or past if its night is over, and keeps its id, notes and photos; a show that isn't watched any
 * more never goes back. Gaps are filled in the UPDATE itself, so a value the
 * person typed meanwhile wins. False when it didn't go on: the show is gone,
 * or the notes wouldn't fit next to the ones it has.
 */
export async function addToSavedShow(
  db: Database,
  userId: string,
  show: SavedShow,
  input: TicketInput,
  lineup: LineupAct[] = [],
  /** The person saw the show's start, or had this pass already: one they typed stays. */
  keepTypedStart = false,
): Promise<boolean> {
  const adds = ticketAdds(show, input);
  const { countUnsaid, ...given } = (input.sourceRefs ?? {}) as TicketRefs;
  // Only where the pass brings the seat. A count next to a seat of their own is theirs.
  const refs: TicketRefs = { ...given, ...(countUnsaid && adds.seat && !show.pricePaid && show.ticketCount === 1 && { countUnsaid }) };
  // The ticket's start was for its own day, and the show has moved since.
  if (show.date && !show.endDate && show.date !== input.date) delete refs.startTime;
  const pass = passOf(refs);
  const notes = input.notes?.trim() || null;
  const typedEnd = show.kind === 'festival' ? input.endDate : undefined;
  const state = deriveShowState({
    date: show.date ?? input.date,
    endDate: show.endDate ?? typedEnd,
    // Only a watched show can stay one: once its night is over it is deleted.
    hasTickets: show.state !== 'watching' || (input.hasTickets ?? true),
    seat: input.seat,
    pricePaid: input.pricePaid,
    clientToday: input.clientToday,
    awaitsDate: await awaitsDate(db, show.id),
  });
  const hasNotes = sql`strpos(E'\\n\\n' || coalesce(${shows.notes}, '') || E'\\n\\n', E'\\n\\n' || ${notes}::text || E'\\n\\n') > 0`;
  const reopens = sql`(${shows.state} = 'watching'
    OR (${shows.state} = 'past' AND ${shows.endDate} IS NULL AND ${typedEnd ?? null}::date IS NOT NULL))`;
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(shows)
      .set({
        // A last day can show that a festival filed as past is still on.
        state: sql`CASE WHEN ${reopens} THEN ${state}::state ELSE ${shows.state} END`,
        // What became of a show is only known once it is over.
        ...(state !== 'past' && { attendance: sql`CASE WHEN ${reopens} THEN NULL ELSE ${shows.attendance} END` }),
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
            WHEN ${hasNotes} THEN ${shows.notes}
            ELSE ${shows.notes} || E'\\n\\n' || ${notes}::text END`,
        }),
        ...(input.tourName && { tourName: sql`coalesce(nullif(${shows.tourName}, ''), ${input.tourName})` }),
        ...(typedEnd && { endDate: sql`coalesce(${shows.endDate}, greatest(${shows.date}, ${typedEnd}::date))` }),
        // What the show came from first stays: the Wallet import reads it. Only a
        // start typed by hand (`confirmStart`) gives way to the ticket's own, unless `keepTypedStart`.
        sourceRefs: sql`${JSON.stringify(refs)}::jsonb || (coalesce(${shows.sourceRefs}, '{}'::jsonb) - ${countUnsaid === false ? 'countUnsaid' : ''}::text - CASE
          WHEN NOT ${keepTypedStart}::boolean AND ${shows.sourceRefs}->>'startTimeTyped' = 'true' AND ${JSON.stringify(refs)}::jsonb ? 'startTime'
          THEN ARRAY['startTime', 'startTimeTyped'] ELSE ARRAY[]::text[] END)
          || CASE WHEN ${pass !== null}::boolean AND ${shows.sourceRefs}->'wallet' IS NOT NULL AND NOT ${hasPass(pass ?? { serialNumber: '' })}
          THEN jsonb_build_object('walletPasses', coalesce(${shows.sourceRefs}->'walletPasses', '[]'::jsonb) || ${JSON.stringify([pass])}::jsonb)
          ELSE '{}'::jsonb END`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(shows.id, show.id),
          eq(shows.userId, userId),
          notes
            ? sql`(${hasNotes} OR coalesce(char_length(nullif(${shows.notes}, '')) + 2, 0) + ${notes.length} <= ${InputMaxLength.notes})`
            : undefined,
        ),
      )
      .returning({ state: shows.state });
    if (row && lineup.length > 0) await addActs(tx, show, lineup);
    return row;
  });
  if (!updated) return false;
  if (updated.state !== 'watching') await extendPass(db, userId, show.id);
  return true;
}

/** Adds the acts the show doesn't have yet, after the ones it has. */
async function addActs(
  tx: Parameters<Parameters<Database['transaction']>[0]>[0],
  show: SavedShow,
  lineup: LineupAct[],
): Promise<void> {
  const there = await tx
    .select({ performerId: showPerformers.performerId, sortOrder: showPerformers.sortOrder })
    .from(showPerformers)
    .where(eq(showPerformers.showId, show.id));
  const known = new Set(there.map((act) => act.performerId));
  const last = Math.max(0, ...there.map((act) => act.sortOrder));
  const added = lineup.filter((act) => !known.has(act.performerId) && known.add(act.performerId));
  if (added.length === 0) return;
  await tx
    .insert(showPerformers)
    .values(
      added.map((act, i) => ({
        showId: show.id,
        performerId: act.performerId,
        // The form may have taken a play for a concert; the saved show knows.
        role:
          show.kind === 'theatre'
            ? ('cast' as const)
            : show.kind === 'festival' && act.role === 'headliner'
              ? ('headliner' as const)
              : ('support' as const),
        characterName: act.characterName ?? null,
        sortOrder: last + 1 + i,
      })),
    )
    .onConflictDoNothing();
}
