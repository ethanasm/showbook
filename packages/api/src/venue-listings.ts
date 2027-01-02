import { and, eq, gt, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { listedPerformances, listedProductions, performances, type Database } from '@showbook/db';
import { addDays, todayInTimeZone } from '@showbook/shared';

/** What `announcements.source_event_id` starts with for a production read from a venue's own website. */
export const LISTING_PREFIX = 'listing:';

/** One performance a person can choose. */
export interface ListedChoice {
  id: string;
  /** The day at the venue. */
  localDate: string;
  /** HH:MM at the venue, or null when only the day is published. */
  localTime: string | null;
  room: string | null;
}

/** What a feed row says about a production whose performances we know. */
export interface ListingSummary {
  /** How many are still to come. */
  performances: number;
  /** The room, when every performance is in the same one. */
  room: string | null;
}

type Reader = Pick<Database, 'select'>;

/** Performances still to come that the venue's site lists and hasn't called off. */
async function upcoming(db: Reader, now: Date, announcementIds: string[]) {
  const rows = await db
    .select({
      announcementId: performances.announcementId,
      id: performances.id,
      localDate: performances.localDate,
      localTime: performances.localTime,
      timeZone: performances.timeZone,
      startsAt: performances.startsAt,
      room: listedPerformances.room,
    })
    .from(performances)
    .innerJoin(listedPerformances, sql`${listedPerformances.id}::text = ${performances.sourceId}`)
    .where(
      and(
        inArray(performances.announcementId, announcementIds),
        eq(performances.status, 'scheduled'),
        isNull(listedPerformances.missingSince),
        gte(performances.localDate, addDays(now.toISOString().slice(0, 10), -1)),
      ),
    )
    .orderBy(performances.localDate, performances.localTime, performances.id);
  return rows.filter((row) =>
    row.startsAt ? row.startsAt > now : row.localDate >= todayInTimeZone(row.timeZone, now),
  );
}

export async function listedChoices(db: Reader, announcementId: string, now = new Date()): Promise<ListedChoice[]> {
  return (await upcoming(db, now, [announcementId])).map(({ id, localDate, localTime, room }) => ({
    id,
    localDate,
    localTime: localTime?.slice(0, 5) ?? null,
    room,
  }));
}

interface ListedRow {
  id: string;
  performanceDates: string[] | null;
  runStartDate: string | null;
  runEndDate: string | null;
}

/**
 * Adds `listing` to the rows with performances to choose from, and `room` to a
 * run whose site names only that. Leaves the others as they are: a concert is
 * one night, so there is nothing to choose.
 */
export async function withListings<T extends ListedRow>(
  db: Reader,
  items: T[],
  now = new Date(),
): Promise<Array<T & { listing?: ListingSummary; room?: string | null }>> {
  if (items.length === 0) return items;
  const found = new Map<string, ListingSummary>();
  for (const { announcementId, room } of await upcoming(db, now, items.map((item) => item.id))) {
    if (!announcementId) continue;
    const sum = found.get(announcementId);
    if (!sum) found.set(announcementId, { performances: 1, room });
    else {
      sum.performances++;
      if (sum.room !== room) sum.room = null;
    }
  }
  const runs = items.filter((item) => !item.performanceDates && item.runStartDate !== item.runEndDate).map((item) => item.id);
  const rooms = new Map(
    runs.length === 0 ? [] : (
      await db
        .select({ id: listedProductions.id, room: listedProductions.room })
        .from(listedProductions)
        .where(and(inArray(listedProductions.id, runs), isNotNull(listedProductions.room)))
    ).map(({ id, room }) => [id, room]),
  );
  return items.map((item) => {
    const listing = found.get(item.id);
    if (listing && (listing.performances > 1 || item.performanceDates?.length !== 1)) return { ...item, listing };
    const room = listing?.room ?? rooms.get(item.id);
    return room ? { ...item, room } : item;
  });
}

/**
 * Adds when a show starts at the venue, where its source says so. A run gets
 * it only when every night it has left starts at the same time.
 */
export async function withStartTimes<T extends { id: string }>(
  db: Reader,
  items: T[],
  now = new Date(),
): Promise<Array<T & { startTime?: string; timeZone?: string | null }>> {
  if (items.length === 0) return items;
  const rows = await db
    .select({
      announcementId: performances.announcementId,
      localTime: sql<string | null>`min(${performances.localTime})`,
      timeZone: sql<string | null>`min(${performances.timeZone})`,
    })
    .from(performances)
    .leftJoin(listedPerformances, sql`${listedPerformances.id}::text = ${performances.sourceId}`)
    .where(
      and(
        inArray(performances.announcementId, items.map((item) => item.id)),
        eq(performances.status, 'scheduled'),
        isNull(listedPerformances.missingSince),
        // Started ones don't count, or today's matinee would hide tonight's time.
        or(
          gt(performances.startsAt, now),
          and(
            isNull(performances.startsAt),
            gte(performances.localDate, addDays(now.toISOString().slice(0, 10), -1)),
          ),
        ),
      ),
    )
    .groupBy(performances.announcementId)
    // Every night known, and all the same.
    .having(sql`count(${performances.localTime}) = count(*) and count(distinct ${performances.localTime}) = 1`);
  const found = new Map(rows.map((row) => [row.announcementId, row]));
  return items.map((item) => {
    const row = found.get(item.id);
    return row?.localTime ? { ...item, startTime: row.localTime.slice(0, 5), timeZone: row.timeZone } : item;
  });
}

/** What the Discover feeds add to each announcement. */
export async function withFeedFacts<T extends ListedRow>(db: Reader, items: T[]) {
  const [listed, timed] = await Promise.all([withListings(db, items), withStartTimes(db, items)]);
  return listed.map((item, i) => ({ ...timed[i]!, ...item }));
}
