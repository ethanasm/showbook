/**
 * How well Showbook knows what is on at a venue: who says so, when they were
 * last asked, and a page somebody suggested. Shown on the venue's page while
 * `SHOW_ALERTS` is on; the words are in packages/shared/src/venue-words.ts.
 */

import { TRPCError } from '@trpc/server';
import { and, desc, eq, gte, isNull, max, sql } from 'drizzle-orm';
import {
  announcements,
  listedPerformances,
  listedProductions,
  listingReads,
  performances,
  userVenueFollows,
  venueListingSuggestions,
  venues,
  venueScrapeRuns,
  type Database,
} from '@showbook/db';
import { child } from '@showbook/observability';
import { addDays, officialPage, SUGGESTIONS_PER_PERSON, todayInTimeZone, type StagePlace } from '@showbook/shared';
import { activeFollowIds, followLimits } from './active-follows';
import { parseScrapeConfig } from './scrape-config';

const log = child({ component: 'api.venue_coverage' });

export interface VenueCoverage {
  /**
   * `performances`: dates and times come in by themselves. `productions`: only
   * when something runs. `manual`: nobody is asked.
   */
  level: 'performances' | 'productions' | 'manual';
  source: 'official' | 'ticketmaster' | null;
  /** Null when it hasn't been read yet, or had nothing on. */
  checkedAt: Date | null;
  /** It should have been read again by now. What it said last still stands. */
  delayed: boolean;
  /** Ticketmaster is asked only for places somebody follows or near their areas, and hasn't been for this one. */
  waiting: boolean;
  timeZone: string | null;
  officialUrl: string | null;
  /** Where everything that is on plays, when it is all in one room. */
  room: string | null;
  /** That room, when it has an address of its own. */
  place: StagePlace | null;
  /** False for one they follow that is set aside, so its shows don't come up in Discover. */
  counts: boolean;
  /** How many of their active venues are taken. Null when there is no limit. */
  places: { active: number; max: number } | null;
  /** The page this person suggested. */
  suggestion: string | null;
}

const HOUR_MS = 3_600_000;
/** Long enough that one failed nightly read isn't called a delay. */
const DELAYED_AFTER_MS = 48 * HOUR_MS;

type Found = Pick<VenueCoverage, 'level' | 'source' | 'checkedAt' | 'officialUrl'> & { everyMs: number };

/** Its own website first: it knows more than Ticketmaster does. */
async function whoSays(db: Database, venue: typeof venues.$inferSelect, today: string): Promise<Found | null> {
  const [read] = await db
    .select()
    .from(listingReads)
    .where(eq(listingReads.venueId, venue.id))
    .orderBy(desc(listingReads.lastReadAt))
    .limit(1);
  if (read) return { level: read.level, source: 'official', checkedAt: read.lastReadAt, officialUrl: read.officialUrl, everyMs: 0 };

  const config = parseScrapeConfig(venue.scrapeConfig);
  if (config) {
    const [run] = await db
      .select({ at: max(venueScrapeRuns.completedAt) })
      .from(venueScrapeRuns)
      .where(
        and(
          eq(venueScrapeRuns.venueId, venue.id),
          eq(venueScrapeRuns.status, 'success'),
          config.savedAt ? gte(venueScrapeRuns.startedAt, new Date(config.savedAt)) : undefined,
        ),
      );
    // A page that was never read says nothing yet, and may be one we can't read.
    if (run?.at) {
      return { level: 'performances', source: 'official', checkedAt: run.at, officialUrl: config.url, everyMs: config.frequencyDays * 24 * HOUR_MS };
    }
  }

  const [listed] = await db
    .select({ at: max(performances.lastSeenAt) })
    .from(performances)
    .where(and(eq(performances.venueId, venue.id), eq(performances.source, 'ticketmaster'), gte(performances.localDate, today)));
  if (listed?.at || venue.ticketmasterVenueId) {
    return { level: 'performances', source: 'ticketmaster', checkedAt: listed?.at ?? null, officialUrl: null, everyMs: 0 };
  }
  return null;
}

/** The one room everything still to come is in. Null when there are several, or none is named. */
async function commonRoom(db: Database, venueId: string, today: string): Promise<{ room: string | null; address: string | null } | null> {
  const rooms = await db
    .selectDistinct({ room: listedPerformances.room, address: sql<string | null>`null` })
    .from(performances)
    .innerJoin(listedPerformances, sql`${listedPerformances.id}::text = ${performances.sourceId}`)
    .where(
      and(
        eq(performances.venueId, venueId),
        eq(performances.status, 'scheduled'),
        isNull(listedPerformances.missingSince),
        gte(performances.localDate, today),
      ),
    )
    .limit(2);
  // Runs without their performances.
  const runs = await db
    .selectDistinct({ room: listedProductions.room, address: listedProductions.roomAddress })
    .from(announcements)
    .innerJoin(listedProductions, eq(listedProductions.id, announcements.id))
    .where(and(eq(announcements.venueId, venueId), isNull(listedProductions.missingSince), gte(listedProductions.runEnd, today)))
    .limit(2);
  return rooms.length + runs.length === 1 ? [...rooms, ...runs][0]! : null;
}

export async function venueCoverage(db: Database, userId: string, venueId: string, now: Date = new Date()): Promise<VenueCoverage> {
  const [venue] = await db.select().from(venues).where(eq(venues.id, venueId)).limit(1);
  if (!venue) throw new TRPCError({ code: 'NOT_FOUND', message: 'Venue not found' });
  const today = venue.timeZone ? todayInTimeZone(venue.timeZone, now) : addDays(now.toISOString().slice(0, 10), -1);
  const [found, stage, limits, active, [suggestion], [follower], [mine]] = await Promise.all([
    whoSays(db, venue, today),
    commonRoom(db, venueId, today),
    followLimits(db, userId, now),
    activeFollowIds(db, userId, 'venues'),
    db
      .select({ url: venueListingSuggestions.url })
      .from(venueListingSuggestions)
      .where(and(eq(venueListingSuggestions.userId, userId), eq(venueListingSuggestions.venueId, venueId))),
    db.select({ one: sql`1` }).from(userVenueFollows).where(eq(userVenueFollows.venueId, venueId)).limit(1),
    db
      .select({ one: sql`1` })
      .from(userVenueFollows)
      .where(and(eq(userVenueFollows.userId, userId), eq(userVenueFollows.venueId, venueId))),
  ]);
  const old = !!found?.checkedAt && now.getTime() - found.checkedAt.getTime() > found.everyMs + DELAYED_AFTER_MS;
  const waiting = found?.source === 'ticketmaster' && !follower && (old || !found.checkedAt);
  return {
    level: found?.level ?? 'manual',
    source: found?.source ?? null,
    checkedAt: found?.checkedAt ?? null,
    delayed: old && !waiting,
    waiting,
    timeZone: venue.timeZone,
    officialUrl: found?.officialUrl ?? null,
    room: stage?.room ?? null,
    place: stage?.room && stage.address ? { name: stage.room, address: stage.address } : null,
    counts: !mine || active.includes(venueId),
    places: limits && { active: active.length, max: limits.venues },
    suggestion: suggestion?.url ?? null,
  };
}

/**
 * Keeps a page somebody says lists the venue's shows. Nothing opens it: an
 * address from a stranger isn't a reason for our server to go anywhere. One
 * per venue, so a second one replaces the first.
 */
export async function suggestListing(
  db: Database, userId: string, { venueId, url }: { venueId: string; url: string },
): Promise<{ suggestion: string }> {
  const page = officialPage(url);
  if (!page) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Enter an official https page.' });
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`listing_suggestions:${userId}`}))`);
    const [venue] = await tx.select({ name: venues.name }).from(venues).where(eq(venues.id, venueId)).limit(1);
    if (!venue) throw new TRPCError({ code: 'NOT_FOUND', message: 'Venue not found' });
    const mine = await tx
      .select({ venueId: venueListingSuggestions.venueId })
      .from(venueListingSuggestions)
      .where(eq(venueListingSuggestions.userId, userId));
    if (mine.length >= SUGGESTIONS_PER_PERSON && !mine.some((s) => s.venueId === venueId)) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: `You can suggest up to ${SUGGESTIONS_PER_PERSON} listings.` });
    }
    await tx
      .insert(venueListingSuggestions)
      .values({ userId, venueId, venueName: venue.name, url: page })
      .onConflictDoUpdate({
        target: [venueListingSuggestions.userId, venueListingSuggestions.venueId],
        set: { url: page, venueName: venue.name, createdAt: new Date() },
      });
  });
  log.info({ event: 'venue.listing_suggested', userId, venueId }, 'Official listing suggested');
  return { suggestion: page };
}
