/**
 * Notices: news about artists and venues somebody follows, as they read them.
 * They are found by packages/jobs/src/find-notices.ts. What a notice says is
 * made from what is known now, so a sale that moved shows its new time.
 */

import { and, asc, eq, gt, gte, inArray, isNotNull, or } from 'drizzle-orm';
import {
  announcements, listedPerformances, listedProductions, performances, performanceSales, performers, showNotices, showPerformers, shows, venues, type Database,
} from '@showbook/db';
import { noticeWords, todayInTimeZone, type NoticeKind, type NoticeReason, type NoticeWords } from '@showbook/shared';
import { loadPerformerNameOverrides } from './performer-names';
import { isListed } from './show-sales';
import { loadVenueNameOverrides } from './venue-names';

export interface Notice {
  id: string;
  /** Null when it is no longer listed, or was called off. */
  words: NoticeWords | null;
  kind: NoticeKind;
  reasons: NoticeReason[];
  title: string;
  venueId: string;
  announcementId: string | null;
  /** The new nights. */
  dates: string[];
  /** Theirs for one of the new nights, if they saved it already. */
  showId: string | null;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type Row = typeof showNotices.$inferSelect;

/** One of theirs, or null. */
export async function getNotice(db: Database, userId: string, id: string, now: Date = new Date()): Promise<Notice | null> {
  const rows = await db.select().from(showNotices).where(and(eq(showNotices.id, id), eq(showNotices.userId, userId)));
  return (await readNotices(db, userId, rows, now))[0] ?? null;
}

/** What is new since then and still on, the first night first, and whether there is more than `max`. For the daily email. */
export async function noticesSince(
  db: Database, userId: string, since: Date, now: Date = new Date(), max = 6,
): Promise<{ notices: Notice[]; more: boolean }> {
  const rows = await db
    .select()
    .from(showNotices)
    .where(and(eq(showNotices.userId, userId), gt(showNotices.createdAt, since)))
    .orderBy(asc(showNotices.firstDate), asc(showNotices.id));
  const notices: Notice[] = [];
  let read = 0;
  for (; read < rows.length && notices.length < max; read += max) {
    const some = await readNotices(db, userId, rows.slice(read, read + max), now);
    notices.push(...some.filter((notice) => notice.words !== null));
  }
  return { notices: notices.slice(0, max), more: notices.length > max || read < rows.length };
}

async function readNotices(db: Database, userId: string, rows: Row[], now: Date): Promise<Notice[]> {
  if (rows.length === 0) return [];
  const artistIds = [...new Set(rows.flatMap((row) => row.performerIds))];
  const names = new Map(
    artistIds.length === 0 ? [] : (
      await db.select({ id: performers.id, name: performers.name }).from(performers).where(inArray(performers.id, artistIds))
    ).map(({ id, name }) => [id, name]),
  );
  const ownVenues = await loadVenueNameOverrides(db, userId, rows.map((row) => row.venueId));
  const ownArtists = await loadPerformerNameOverrides(db, userId, artistIds);
  const nameOf = (id: string) => ownArtists.get(id) ?? names.get(id);

  const notices: Notice[] = [];
  for (const row of rows) {
    const [venue] = await db
      .select({ name: venues.name, city: venues.city, timeZone: venues.timeZone })
      .from(venues)
      .where(eq(venues.id, row.venueId));
    const [performance] = row.performanceId
      ? await db.select().from(performances).where(eq(performances.id, row.performanceId))
      : [];
    const announcementId = performance?.announcementId ?? row.announcementId;
    const [listing] = announcementId
      ? await db.select().from(announcements).where(eq(announcements.id, announcementId))
      : [];
    const timeZone = performance?.timeZone ?? venue?.timeZone ?? null;
    const today = todayInTimeZone(timeZone ?? 'America/Los_Angeles', now);
    const saved = listing ? await savedNights(db, userId, row, listing, today) : [];
    const mine = saved.find((show) => show.date !== null && row.dates.includes(show.date));
    const base = { id: row.id, kind: row.kind, reasons: row.reasons, title: row.title, venueId: row.venueId, announcementId: announcementId ?? null, dates: row.dates, showId: mine?.id ?? null };
    const off = !venue || !listing || row.lastDate < today || listing.onSaleStatus === 'cancelled' ||
      (row.dates.length === 1 && performance !== undefined && performance.status !== 'scheduled');
    if (off) {
      notices.push({ ...base, words: null });
      continue;
    }
    // A night that moved since is still the news.
    const dates = row.dates.length === 1 && performance ? [performance.localDate] : row.dates;
    const other = saved.find((show) => show.date !== null && !dates.includes(show.date));
    notices.push({
      ...base,
      words: noticeWords({
        kind: row.kind,
        reasons: row.reasons,
        act: (listing.headlinerPerformerId && ownArtists.get(listing.headlinerPerformerId)) || row.title,
        artists: row.performerIds.flatMap((id) => nameOf(id) ?? []),
        venue: ownVenues.get(row.venueId) ?? venue.name,
        // Older imports store this word for a city nobody knew.
        city: venue.city === 'Unknown' ? null : venue.city,
        room: await roomOf(db, performance?.sourceId ?? null, listing.id, venue.name),
        dates,
        runStart: row.kind === 'extension' ? listing.runStartDate : null,
        runEnd: !performance && !listing.performanceDates && listing.runEndDate !== listing.runStartDate ? listing.runEndDate : null,
        startsAt: performance?.startsAt ?? null,
        timeZone,
        sameDay: dates.length === 1 && performance !== undefined && (await alsoThatDay(db, performance)),
        sale: dates.length === 1 && performance ? await nextSale(db, performance.id, now) : null,
        otherNight: other ? { date: other.date!, state: other.state as 'watching' | 'ticketed' } : null,
        today,
        madeOn: todayInTimeZone(timeZone ?? 'America/Los_Angeles', row.createdAt),
      }),
    });
  }
  return notices;
}

/** Where a company plays that isn't at home, by its own website. */
async function roomOf(db: Database, sourceId: string | null, announcementId: string, venue: string): Promise<string | null> {
  // Ticketmaster's ids aren't ours, and asking for one as if it were fails.
  if (sourceId && !UUID.test(sourceId)) return null;
  // A run without its performances names the room for all of it.
  const [listed] = sourceId
    ? await db.select({ room: listedPerformances.room }).from(listedPerformances).where(eq(listedPerformances.id, sourceId))
    : await db.select({ room: listedProductions.room }).from(listedProductions).where(eq(listedProductions.id, announcementId));
  return listed?.room && listed.room !== venue ? listed.room : null;
}

/** Nights of the same act at the same venue that they have saved. */
function savedNights(db: Database, userId: string, row: Row, listing: typeof announcements.$inferSelect, today: string) {
  const act = listing.headlinerPerformerId
    ? inArray(
        shows.id,
        db.select({ id: showPerformers.showId }).from(showPerformers).where(eq(showPerformers.performerId, listing.headlinerPerformerId)),
      )
    : undefined;
  const production = eq(shows.productionName, listing.productionName ?? listing.headliner);
  return db
    .select({ id: shows.id, date: shows.date, state: shows.state })
    .from(shows)
    .where(
      and(
        eq(shows.userId, userId),
        eq(shows.venueId, row.venueId),
        inArray(shows.state, ['watching', 'ticketed']),
        gte(shows.date, today),
        act ? or(act, production) : production,
      ),
    )
    .orderBy(asc(shows.date));
}

async function alsoThatDay(db: Database, { id, announcementId, localDate, localTime, venueId }: typeof performances.$inferSelect): Promise<boolean> {
  if (!announcementId || !localTime) return false;
  const others = await db
    .select({ id: performances.id, localTime: performances.localTime })
    .from(performances)
    .innerJoin(announcements, eq(announcements.id, performances.announcementId))
    .where(
      and(
        eq(performances.venueId, venueId), eq(performances.localDate, localDate), eq(performances.status, 'scheduled'),
        isNotNull(performances.localTime),
        eq(
          announcements.headliner,
          db.select({ headliner: announcements.headliner }).from(announcements).where(eq(announcements.id, announcementId)),
        ),
      ),
    );
  return others.some((other) => other.id !== id && other.localTime !== localTime);
}

async function nextSale(db: Database, performanceId: string, now: Date) {
  const [sale] = await db
    .select({ kind: performanceSales.kind, name: performanceSales.name, startsAt: performanceSales.startsAt })
    .from(performanceSales)
    .innerJoin(performances, eq(performances.id, performanceSales.performanceId))
    .where(and(eq(performanceSales.performanceId, performanceId), isListed(), gt(performanceSales.startsAt, now)))
    .orderBy(asc(performanceSales.startsAt))
    .limit(1);
  return sale ?? null;
}
