/**
 * A watched show without a date: a run saved before anyone picked a night.
 * Nothing is ever picked for them. Either they choose one of the performances
 * the listing names, or they type the date and time from their ticket.
 */

import { TRPCError } from '@trpc/server';
import { and, asc, eq, exists, gte, sql } from 'drizzle-orm';
import {
  announcements,
  listedPerformances,
  performances,
  showAnnouncementLinks,
  shows,
  venues,
  type Database,
} from '@showbook/db';
import { child } from '@showbook/observability';
import { addDays, DATE_WORDS, instantInZone, isTimeZone, todayInTimeZone, type StagePlace } from '@showbook/shared';
import { leavePerformance } from './schedule/leave';
import { placesOf, zoneLabel } from './show-clock';
import { timeZoneAt } from './venue-time-zone';
import type { ListedChoice } from './venue-listings';

const log = child({ component: 'api.undated_show' });

export interface UndatedShow {
  /** The run's first and last day. Null when its listing names none. */
  runStart: string | null;
  runEnd: string | null;
  /** "PT", for the time they type. */
  zone: string | null;
  officialUrl: string | null;
  /** The stage it plays on, when that isn't at the venue's address. */
  place: StagePlace | null;
  /** Every performance still to come that the listing names, in order. */
  choices: ListedChoice[];
}

type Reader = Pick<Database, 'select'>;

async function findUndated(db: Reader, userId: string, showId: string) {
  const [row] = await db
    .select({
      state: shows.state,
      date: shows.date,
      performanceId: shows.performanceId,
      sourceRefs: shows.sourceRefs,
      ticketUrl: shows.ticketUrl,
      timeZone: venues.timeZone,
      latitude: venues.latitude,
      longitude: venues.longitude,
      listingUrl: announcements.ticketUrl,
      firstDay: sql<string | null>`coalesce(${announcements.runStartDate}, ${announcements.showDate})::text`,
      lastDay: sql<string | null>`coalesce(${announcements.runEndDate}, ${announcements.showDate})::text`,
    })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(showAnnouncementLinks, eq(showAnnouncementLinks.showId, shows.id))
    .leftJoin(announcements, eq(announcements.id, showAnnouncementLinks.announcementId))
    .where(and(eq(shows.id, showId), eq(shows.userId, userId)))
    .orderBy(asc(announcements.showDate))
    .limit(1);
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  const timeZone = isTimeZone(row.timeZone)
    ? row.timeZone!
    : row.latitude != null && row.longitude != null ? timeZoneAt(row.latitude, row.longitude) : null;
  return { ...row, timeZone };
}

/** The performances of what the show was saved from that haven't started, been called off or gone from the page. */
async function choicesFor(db: Database, showId: string, now: Date): Promise<ListedChoice[]> {
  const rows = await db
    .select({
      id: performances.id,
      localDate: performances.localDate,
      localTime: performances.localTime,
      timeZone: performances.timeZone,
      startsAt: performances.startsAt,
      room: listedPerformances.room,
      listedId: listedPerformances.id,
      missingSince: listedPerformances.missingSince,
    })
    .from(performances)
    .leftJoin(listedPerformances, sql`${listedPerformances.id}::text = ${performances.sourceId}`)
    .where(
      and(
        eq(performances.status, 'scheduled'),
        gte(performances.localDate, addDays(now.toISOString().slice(0, 10), -1)),
        exists(
          db
            .select({ one: sql`1` })
            .from(showAnnouncementLinks)
            .where(and(eq(showAnnouncementLinks.showId, showId), eq(showAnnouncementLinks.announcementId, performances.announcementId))),
        ),
      ),
    )
    .orderBy(performances.localDate, performances.localTime, performances.id);
  return rows
    .filter((row) => !row.missingSince)
    .filter((row) => (row.startsAt ? row.startsAt > now : row.localDate >= todayInTimeZone(row.timeZone, now)))
    .map(({ id, localDate, localTime, room }) => ({ id, localDate, localTime: localTime?.slice(0, 5) ?? null, room }));
}

/** Null when it has a date, or isn't only being watched. */
export async function undatedShow(db: Database, userId: string, showId: string, now: Date = new Date()): Promise<UndatedShow | null> {
  const show = await findUndated(db, userId, showId);
  if (show.date || show.state !== 'watching') return null;
  return {
    runStart: show.firstDay,
    runEnd: show.lastDay,
    zone: show.timeZone && zoneLabel(show.timeZone, show.firstDay ? instantInZone(show.firstDay, '12:00', show.timeZone) : now),
    officialUrl: show.listingUrl ?? show.ticketUrl,
    place: (await placesOf(db, [showId])).get(showId) ?? null,
    choices: await choicesFor(db, showId, now),
  };
}

export type DateChoice = { performanceId: string } | { date: string; time: string };

/** Gives it the date they chose. Sent twice, the second changes nothing. */
export async function setShowDate(
  db: Database, userId: string, showId: string, choice: DateChoice, now: Date = new Date(),
): Promise<{ date: string }> {
  const show = await findUndated(db, userId, showId);
  const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
  const { startTime, startTimeTyped: _typed, ...rest } = (show.sourceRefs ?? {}) as Record<string, unknown>;
  let set: { date: string; performanceId?: string; sourceRefs?: Record<string, unknown> };
  if ('performanceId' in choice) {
    if (show.date && show.performanceId === choice.performanceId) return { date: show.date };
    const chosen = (await choicesFor(db, showId, now)).find((c) => c.id === choice.performanceId);
    if (!chosen) throw refuse(DATE_WORDS.gone);
    set = { date: chosen.localDate, performanceId: chosen.id };
  } else {
    const { date, time } = choice;
    if (show.date === date && startTime === time) return { date };
    const over = show.timeZone ? instantInZone(date, time, show.timeZone) <= now : date < todayInTimeZone(null, now);
    if (over) throw refuse(DATE_WORDS.past);
    if ((show.firstDay && date < show.firstDay) || (show.lastDay && date > show.lastDay)) throw refuse(DATE_WORDS.outside);
    // Typed, so a later ticket's own start replaces it.
    set = { date, sourceRefs: { ...rest, startTime: time, startTimeTyped: true } };
  }
  const saved = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(shows)
      .set({ ...set, updatedAt: new Date() })
      // It can have got a date or a ticket since it was read.
      .where(and(eq(shows.id, showId), eq(shows.userId, userId), eq(shows.state, 'watching'), sql`${shows.date} is null`))
      .returning({ id: shows.id });
    if (row) await leavePerformance(tx, showId);
    return row;
  });
  if (!saved) {
    // The same choice, sent twice at once: the other one saved it.
    const now = await findUndated(db, userId, showId);
    const { startTime: kept } = (now.sourceRefs ?? {}) as Record<string, unknown>;
    if (now.date === set.date && ('performanceId' in choice ? now.performanceId === choice.performanceId : kept === choice.time)) return { date: set.date };
    throw new TRPCError({ code: 'CONFLICT', message: DATE_WORDS.taken });
  }
  log.info({ event: 'show.date_chosen', userId, showId, listed: 'performanceId' in choice }, 'Date chosen for a watched show');
  return { date: set.date };
}
