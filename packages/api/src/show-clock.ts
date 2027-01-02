import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { listedPerformances, listedProductions, performances, showPlans, shows as savedShows, showSchedules, type Database } from '@showbook/db';
import { addDays, instantInZone, isTimeZone, showOverAt, type ShowClock, type StagePlace } from '@showbook/shared';
import { nightOf, scheduleChangesOn } from './schedule/night';
import { showAlertsOn } from './show-alerts';
import { isOnePerformance } from './show-sales';
import { timeZoneAt } from './venue-time-zone';

type Performance = Pick<
  typeof performances.$inferSelect,
  'localDate' | 'localTime' | 'timeZone' | 'endsAt' | 'source' | 'lastSeenAt'
>;
/** What a change of plans gave the show. */
type Change = Pick<typeof showSchedules.$inferSelect, 'forDate' | 'status' | 'startTime' | 'timeZone'>;
type Plan = typeof showPlans.$inferSelect;

export interface ClockedShow {
  id: string;
  date: string | null;
  endDate: string | null;
  performanceId: string | null;
  venueId: string;
  sourceRefs: unknown;
  ticketStatus: 'sold_out' | 'cancelled' | null;
  /** A new venue has coordinates at once, and its zone stored from the nightly job. */
  venue: { timeZone: string | null; latitude?: number | null; longitude?: number | null };
}

/** "PT", or "GMT+1" where a zone has no such short name. */
export function zoneLabel(timeZone: string, at: Date): string {
  const name = (timeZoneName: 'shortGeneric' | 'short') =>
    new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName }).formatToParts(at).find((p) => p.type === 'timeZoneName')!.value;
  const generic = name('shortGeneric');
  return /^[A-Z]{2,4}$/.test(generic) ? generic : name('short');
}

export const clockTime = (value: unknown): string | null =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d/.test(value) ? value.slice(0, 5) : null;

const wallTime = (at: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(at);

/**
 * A show's evening on its venue's clock. Times come from what its owner wrote
 * down first, then a change of plans, its listing and its ticket. Nothing is
 * ever filled in.
 */
export function showClock(show: ClockedShow, performance: Performance | null, plan: Plan | null, change: Change | null = null): ShowClock | null {
  const { date } = show;
  if (!date) return null;
  // The listing may have moved on, or the show been given another day.
  const listed = performance?.localDate === date ? performance : null;
  const own = plan?.forDate === date ? plan : null;
  const changed = change?.forDate === date ? change : null;
  const { latitude, longitude } = show.venue;
  const timeZone =
    [changed?.timeZone, listed?.timeZone, show.venue.timeZone].find((zone) => isTimeZone(zone)) ??
    (latitude != null && longitude != null ? timeZoneAt(latitude, longitude) : null);

  const listedStart = clockTime(listed?.localTime);
  const start = clockTime(changed?.startTime) ?? listedStart ?? clockTime((show.sourceRefs as { startTime?: unknown } | null)?.startTime);
  const doors = clockTime(own?.doorsTime);
  const ownEnd = clockTime(own?.endsTime);
  if (!timeZone) {
    return { zone: null, timeZone: null, start, doors, ends: ownEnd, dayStartsAt: null, doorsAt: null, startsAt: null, endsAt: null, overAt: null };
  }

  const at = (day: string, time: string) => instantInZone(day, time, timeZone);
  const startsAt = start ? at(date, start) : null;
  const endsAt = ownEnd ? at(ownEnd <= (start ?? '12:00') ? addDays(date, 1) : date, ownEnd) : changed?.startTime && listedStart !== start ? null : (listed?.endsAt ?? null);
  const lastDay = show.endDate && show.endDate > date ? show.endDate : date;
  return {
    zone: zoneLabel(timeZone, startsAt ?? at(date, '12:00')),
    timeZone,
    start,
    doors,
    ends: endsAt && wallTime(endsAt, timeZone),
    dayStartsAt: at(date, '00:00').toISOString(),
    doorsAt: doors ? at(date, doors).toISOString() : null,
    startsAt: startsAt?.toISOString() ?? null,
    endsAt: endsAt?.toISOString() ?? null,
    overAt: showOverAt({ lastDay, timeZone, endsAt: lastDay === date ? endsAt : null }).toISOString(),
  };
}

export interface ShowPlan {
  doors: string | null;
  ends: string | null;
  entrance: string | null;
  entryNotes: string | null;
  updatedAt: string;
}

export interface ShowEvening {
  clock: ShowClock | null;
  plan: ShowPlan | null;
  /** Put off without a new date, or called off. Null otherwise. */
  schedule: 'postponed' | 'cancelled' | null;
  /** Where the listed start came from, when it was last seen there, and the room it names. */
  listing: { source: string; checkedAt: string; room: string | null } | null;
  /** The stage it plays on, when that has an address of its own. */
  place: StagePlace | null;
}

/** The stages away from the venue that shows were saved for, by show. */
export async function placesOf(db: Pick<Database, 'select'>, showIds: string[]): Promise<Map<string, StagePlace>> {
  if (!showAlertsOn() || showIds.length === 0) return new Map();
  const rows = await db
    .select({ showId: savedShows.id, name: listedProductions.room, address: listedProductions.roomAddress })
    .from(savedShows)
    .innerJoin(listedProductions, and(eq(listedProductions.id, savedShows.listedProductionId), eq(listedProductions.shownVenueId, savedShows.venueId)))
    .where(and(inArray(savedShows.id, showIds), isNotNull(listedProductions.room), isNotNull(listedProductions.roomAddress)));
  return new Map(rows.map(({ showId, name, address }) => [showId, { name: name!, address: address! }]));
}

/**
 * For a map: a show on another stage loses its presenter's coordinates, since
 * nothing knows the stage's, and says where it is instead.
 */
export function offPresenterPin<T extends { venue: { latitude: number | null; longitude: number | null } }>(row: T, place: StagePlace | null | undefined): T & { place?: StagePlace } {
  return place ? { ...row, venue: { ...row.venue, latitude: null, longitude: null }, place } : row;
}

/** The evening of each show, by its id. */
export async function loadEvenings(db: Database, shows: readonly ClockedShow[]): Promise<Map<string, ShowEvening>> {
  if (shows.length === 0) return new Map();
  const showIds = shows.map((s) => s.id);
  const [listed, plans, changes, places] = await Promise.all([
    db
      .select({
        showId: savedShows.id,
        localDate: performances.localDate,
        localTime: performances.localTime,
        timeZone: performances.timeZone,
        endsAt: performances.endsAt,
        source: performances.source,
        lastSeenAt: performances.lastSeenAt,
        status: performances.status,
        room: listedPerformances.room,
        venueId: performances.venueId,
      })
      .from(savedShows)
      .innerJoin(performances, isOnePerformance())
      .leftJoin(listedPerformances, sql`${listedPerformances.id}::text = ${performances.sourceId}`)
      .where(and(inArray(savedShows.id, showIds), isNotNull(savedShows.date))),
    db.select().from(showPlans).where(inArray(showPlans.showId, showIds)),
    scheduleChangesOn() ? db.select().from(showSchedules).where(inArray(showSchedules.showId, showIds)) : [],
    placesOf(db, showIds),
  ]);
  const performanceOf = new Map(listed.map((p) => [p.showId, p]));
  const byShow = new Map(plans.map((p) => [p.showId, p]));
  const changeOf = new Map(changes.map((c) => [c.showId, c]));
  return new Map(
    shows.map((show) => {
      const performance = performanceOf.get(show.id) ?? null;
      const plan = byShow.get(show.id) ?? null;
      const change = changeOf.get(show.id) ?? null;
      const clock = showClock(show, performance, plan, change);
      const { status } = nightOf({ ...show, ticketTime: null, venueZone: null, schedule: change, performance });
      const sameDay = plan?.forDate === show.date;
      return [
        show.id,
        {
          clock,
          schedule: scheduleChangesOn() && status !== 'scheduled' ? status : null,
          plan: plan && {
            doors: sameDay ? clockTime(plan.doorsTime) : null,
            ends: sameDay ? clockTime(plan.endsTime) : null,
            entrance: plan.entrance,
            entryNotes: plan.entryNotes,
            updatedAt: plan.updatedAt.toISOString(),
          },
          listing:
            performance && performance.localDate === show.date && performance.localTime && clockTime(performance.localTime) === clock?.start
              ? {
                  source: performance.source,
                  checkedAt: performance.lastSeenAt.toISOString(),
                  // A show that moved to another venue keeps its performance, but not the room.
                  room: showAlertsOn() && performance.venueId === show.venueId ? performance.room : null,
                }
              : null,
          place: places.get(show.id) ?? null,
        },
      ];
    }),
  );
}
