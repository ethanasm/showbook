import { and, asc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import {
  announcements,
  db,
  listedPerformances,
  listedProductions,
  performances,
  showAnnouncementLinks,
  shows,
  venues,
} from '@showbook/db';
import { LISTING_PREFIX, recordPerformance } from '@showbook/api';
import { child } from '@showbook/observability';
import { todayInTimeZone } from '@showbook/shared';
import { LISTING_SOURCES, type ListingSource } from '@showbook/scrapers';

const log = child({ component: 'jobs.publish-listings' });

/** Off unless asked for. Off, the next run takes them out of Discover again. */
export const showsVenueListings = (env: NodeJS.ProcessEnv = process.env): boolean => env.VENUE_SHOWS === 'on';

export interface PublishedListings {
  productions: number;
  performances: number;
  /** Left out because Ticketmaster already lists the same production there. */
  duplicates: number;
  removed: number;
}

/**
 * Puts the productions read from venues' own websites into Discover: one
 * announcement each, with its exact performances. Works from what is stored,
 * asks nobody anything and costs nothing. An announcement has the id of its
 * production, so one that was cleaned up in between comes back as itself.
 */
export async function publishListings(
  now: Date = new Date(),
  sources: readonly ListingSource[] = LISTING_SOURCES,
  on: boolean = showsVenueListings(),
): Promise<PublishedListings> {
  const result: PublishedListings = { productions: 0, performances: 0, duplicates: 0, removed: 0 };
  if (!on) {
    // A show someone saved from one is theirs and stays. Only the link goes.
    const gone = await db
      .delete(announcements)
      .where(and(eq(announcements.source, 'scraped'), like(announcements.sourceEventId, `${LISTING_PREFIX}%`)))
      .returning({ id: announcements.id });
    result.removed = gone.length;
    if (gone.length > 0) log.info({ event: 'listings.published', ...result }, 'Venue listings taken out of Discover');
    return result;
  }
  for (const source of sources) await publishSource(source, now, result);
  log.info({ event: 'listings.published', ...result }, 'Venue listings put in Discover');
  return result;
}

async function publishSource(source: ListingSource, now: Date, result: PublishedListings): Promise<void> {
  const today = todayInTimeZone(source.timeZone, now);
  const productions = await db.select().from(listedProductions).where(eq(listedProductions.source, source.id));
  let venueId: string | null = null;
  for (const production of productions) {
    const listed = await db
      .select()
      .from(listedPerformances)
      .where(eq(listedPerformances.productionId, production.id))
      .orderBy(asc(listedPerformances.localDate), asc(listedPerformances.localTime));
    const current = listed.filter((p) => !p.missingSince && p.status === 'scheduled');
    const dates = [...new Set(current.map((p) => p.localDate))];
    // Not an opening night that has been: a row is filed under this day.
    const next = dates.find((date) => date >= today);
    const known = await db.$count(announcements, eq(announcements.id, production.id));
    // Nothing left to choose. One that is already there keeps its last good
    // dates, because a page that lists nothing may be one we misread.
    if (!next && !known) continue;
    // Every night left is called off, which the page does say.
    if (!next && listed.some((p) => !p.missingSince && p.localDate >= today)) {
      result.removed += await takeOut(production.id);
      continue;
    }
    venueId ??= await venueFor(source);

    const first = dates[0] ?? next;
    const last = dates.at(-1) ?? next;
    const theirs = first && last && (await listedByTicketmaster(venueId, production.title, first, last));
    if (theirs) {
      result.duplicates++;
      result.removed += await takeOut(production.id, theirs);
      continue;
    }

    const ahead = current.filter((p) => p.localDate >= today);
    const values = next && {
      venueId,
      kind: source.kind,
      headliner: production.title,
      productionName: production.title,
      showDate: next,
      runStartDate: first!,
      runEndDate: last!,
      performanceDates: dates,
      onSaleStatus: ahead.some((p) => p.ticketsSeenAt) ? ('on_sale' as const) : ('announced' as const),
      // The production's own page. Each performance keeps its own link.
      ticketUrl: production.url,
    };
    const id = venueId;
    await db.transaction(async (tx) => {
      if (values) {
        await tx
          .insert(announcements)
          .values({
            ...values,
            id: production.id,
            source: 'scraped',
            sourceEventId: `${LISTING_PREFIX}${production.id}`,
            // So that the daily email doesn't call everything new on the day this is switched on.
            discoveredAt: production.firstSeenAt,
          })
          .onConflictDoUpdate({ target: announcements.id, set: values });
      }
      // A cancelled or moved one too: a saved show may point at it.
      for (const p of listed) {
        await recordPerformance(tx, {
          source: source.id,
          sourceId: p.id,
          venueId: id,
          announcementId: production.id,
          localDate: p.localDate,
          localTime: p.localTime?.slice(0, 5) ?? null,
          timeZone: p.timeZone,
          endsAt: p.endsAt,
          status: p.status,
          ticketUrl: p.ticketUrl,
        });
      }
      await linkSavedShows(tx, production, id, dates);
    });
    result.productions++;
    result.performances += ahead.length;
  }
}

/** Shows saved from it go with the row that takes its place, if there is one. */
async function takeOut(id: string, replacement?: string): Promise<number> {
  return db.transaction(async (tx) => {
    if (replacement) {
      const links = await tx
        .select({ showId: showAnnouncementLinks.showId })
        .from(showAnnouncementLinks)
        .where(eq(showAnnouncementLinks.announcementId, id));
      if (links.length > 0) {
        await tx
          .insert(showAnnouncementLinks)
          .values(links.map(({ showId }) => ({ showId, announcementId: replacement })))
          .onConflictDoNothing();
      }
    }
    return (await tx.delete(announcements).where(eq(announcements.id, id)).returning({ id: announcements.id })).length;
  });
}

/**
 * Taking a row out of Discover drops its links to the shows people saved.
 * When it comes back they are theirs again, or saving would make a second
 * show. "Not sure yet" has no performance to go by, so the title, the place
 * and the day decide.
 */
async function linkSavedShows(
  tx: Pick<typeof db, 'insert' | 'select'>,
  production: { id: string; title: string },
  venueId: string,
  dates: string[],
): Promise<void> {
  const unlinked = await tx
    .select({ showId: shows.id })
    .from(shows)
    .leftJoin(showAnnouncementLinks, eq(showAnnouncementLinks.showId, shows.id))
    .leftJoin(performances, eq(performances.id, shows.performanceId))
    .where(
      and(
        eq(shows.venueId, venueId),
        isNull(showAnnouncementLinks.showId),
        or(
          eq(performances.announcementId, production.id),
          and(
            isNull(shows.performanceId),
            sql`lower(${shows.productionName}) = lower(${production.title})`,
            or(isNull(shows.date), dates.length > 0 ? inArray(shows.date, dates) : undefined),
          ),
        ),
      ),
    );
  if (unlinked.length === 0) return;
  await tx
    .insert(showAnnouncementLinks)
    .values(unlinked.map(({ showId }) => ({ showId, announcementId: production.id })))
    .onConflictDoNothing();
}

/** The venue, by name and city. Its place is in the source, so nothing is looked up. */
async function venueFor({ venue, timeZone }: ListingSource): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`listings.venue:${venue.name}`}))`);
    const [known] = await tx
      .select({ id: venues.id })
      .from(venues)
      .where(and(sql`lower(${venues.name}) = lower(${venue.name})`, sql`lower(${venues.city}) = lower(${venue.city})`))
      .orderBy(asc(venues.createdAt), asc(venues.id))
      .limit(1);
    if (known) return known.id;
    const [created] = await tx.insert(venues).values({ ...venue, timeZone }).returning({ id: venues.id });
    return created!.id;
  });
}

async function listedByTicketmaster(venueId: string, title: string, first: string, last: string): Promise<string | undefined> {
  const [found] = await db
    .select({ id: announcements.id })
    .from(announcements)
    .where(and(
      eq(announcements.venueId, venueId),
      eq(announcements.source, 'ticketmaster'),
      sql`lower(coalesce(${announcements.productionName}, ${announcements.headliner})) = lower(${title})`,
      sql`${announcements.showDate} <= ${last}::date`,
      sql`coalesce(${announcements.runEndDate}, ${announcements.showDate}) >= ${first}::date`,
    ))
    .orderBy(asc(announcements.showDate), asc(announcements.id))
    .limit(1);
  return found?.id;
}
