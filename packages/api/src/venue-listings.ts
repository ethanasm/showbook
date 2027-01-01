import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { listedPerformances, performances, type Database } from '@showbook/db';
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

/** Adds `listing` to the rows whose performances we know, and leaves the others as they are. */
export async function withListings<T extends { id: string }>(
  db: Reader,
  items: T[],
  now = new Date(),
): Promise<Array<T & { listing?: ListingSummary }>> {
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
  if (found.size === 0) return items;
  return items.map((item) => {
    const listing = found.get(item.id);
    return listing ? { ...item, listing } : item;
  });
}
