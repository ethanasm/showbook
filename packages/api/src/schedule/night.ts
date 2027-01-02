/**
 * When a saved show is, put together from what its seller lists, what a
 * change or a ticket said, and what its owner set by hand.
 */

import { eq, sql, type SQL } from 'drizzle-orm';
import { performances, shows, showSchedules, venues, type Database } from '@showbook/db';
import { instantInZone, isTimeZone } from '@showbook/shared';
import { isOfShow } from '../show-sales';
import { cleanTime } from '../ticket-match';

/** Off until the screens are released: nothing is recorded and no reminder goes out. */
export const scheduleChangesOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.SCHEDULE_CHANGES === 'on';

type Performance = typeof performances.$inferSelect;
type ShowSchedule = typeof showSchedules.$inferSelect;

export interface NightParts {
  date: string | null;
  ticketStatus: 'sold_out' | 'cancelled' | null;
  /** The start a ticket gave, kept with the show. */
  ticketTime: string | null;
  venueZone: string | null;
  schedule: Pick<ShowSchedule, 'forDate' | 'status' | 'startTime' | 'timeZone'> | null;
  performance: Pick<Performance, 'localDate' | 'localTime' | 'timeZone' | 'endsAt' | 'status'> | null;
}

export interface Night {
  status: 'scheduled' | 'postponed' | 'cancelled';
  date: string | null;
  /** HH:MM at the venue. Null when nobody said, never midnight. */
  time: string | null;
  timeZone: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
}

export function nightOf({ date, ticketStatus, ticketTime, venueZone, schedule, performance }: NightParts): Night {
  // Both are about one date. A show given another by hand leaves them behind.
  const own = schedule?.forDate && schedule.forDate === date ? schedule : null;
  const listed = performance?.localDate === date ? performance : null;
  const time = cleanTime(own?.startTime ?? listed?.localTime ?? ticketTime) ?? null;
  const timeZone = [own?.timeZone, listed?.timeZone, venueZone].find(isTimeZone) ?? null;
  const status = own?.status ?? listed?.status ?? 'scheduled';
  return {
    status: ticketStatus === 'cancelled' ? 'cancelled' : own?.status === 'cancelled' ? 'scheduled' : status,
    date,
    time,
    timeZone,
    startsAt: date && time && timeZone ? instantInZone(date, time, timeZone) : null,
    endsAt: listed && cleanTime(listed.localTime) === time ? listed.endsAt : null,
  };
}

/**
 * The start a ticket gave, else the one the listing has for that day, if all
 * of the day's performances start together: a show saved from a listing isn't
 * tied to one of them.
 */
const startTimeOf = () => sql<string | null>`coalesce(${shows.sourceRefs}->>'startTime', (
  select min(${performances.localTime})::text from ${performances}
  where ${shows.performanceId} is null and ${shows.kind} <> 'festival' and ${isOfShow()}
  having count(distinct ${performances.localTime}) = 1))`;

/** For a venue whose zone isn't known: the one its listing has. */
const listedZone = () => sql<string | null>`coalesce(${venues.timeZone}, (
  select min(${performances.timeZone}) from ${performances}
  where ${shows.performanceId} is null and ${isOfShow()}
  having count(distinct ${performances.timeZone}) = 1))`;

/** Shows with everything `nightOf` needs. */
export async function loadNights(db: Pick<Database, 'select'>, where: SQL | undefined) {
  const rows = await db
    .select({ show: shows, ticketTime: startTimeOf(), zone: listedZone(), venue: venues, schedule: showSchedules, performance: performances })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(showSchedules, eq(showSchedules.showId, shows.id))
    .leftJoin(performances, eq(performances.id, shows.performanceId))
    .where(where);
  return rows.map((row) => ({
    ...row,
    night: nightOf({
      date: row.show.date,
      ticketStatus: row.show.ticketStatus,
      ticketTime: row.ticketTime,
      venueZone: row.zone,
      schedule: row.schedule,
      performance: row.performance,
    }),
  }));
}

/** Whether a saved show waits for a new date, so that its old one passing doesn't end it. */
export async function awaitsDate(db: Pick<Database, 'select'>, showId: string): Promise<boolean> {
  if (!scheduleChangesOn()) return false;
  const [loaded] = await loadNights(db, eq(shows.id, showId));
  return loaded !== undefined && loaded.show.state !== 'past' && loaded.night.status === 'postponed';
}

export type LoadedNight = Awaited<ReturnType<typeof loadNights>>[number];
