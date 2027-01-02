import { and, asc, eq, inArray, isNull, like, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  announcements,
  db,
  listedPerformances,
  listedProductions,
  listingReads,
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
    for (const source of sources) await publishSource(source, now, { ...result }, false);
    if (gone.length > 0) log.info({ event: 'listings.published', ...result }, 'Venue listings taken out of Discover');
    return result;
  }
  for (const source of sources) await publishSource(source, now, result, true);
  log.info({ event: 'listings.published', ...result }, 'Venue listings put in Discover');
  return result;
}

type Tx = Pick<typeof db, 'select' | 'selectDistinctOn' | 'insert' | 'update' | 'delete'>;

/**
 * Switched off or out of Discover, a production's performances are still kept
 * up to date once someone could have saved them: the nightly job deletes a
 * saved show after its day unless it knows that the night was put off.
 */
async function publishSource(source: ListingSource, now: Date, result: PublishedListings, on: boolean): Promise<void> {
  const today = todayInTimeZone(source.timeZone, now);
  const productions = await db
    .select()
    .from(listedProductions)
    .where(eq(listedProductions.source, source.id))
    .orderBy(asc(listedProductions.firstSeenAt), asc(listedProductions.id));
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
    const [stored] = await db
      .select({ venueId: performances.venueId })
      .from(performances)
      .where(and(eq(performances.source, source.id), inArray(performances.sourceId, listed.map((p) => p.id))))
      .limit(1);
    // Every night left is called off, which the page does say.
    const calledOff = !next && listed.some((p) => !p.missingSince && p.localDate >= today);
    // Nothing left to choose. One that is already there keeps its last good
    // dates, because a page that lists nothing may be one we misread.
    const wanted = on && !calledOff && (!!next || known > 0);
    if (!wanted && !stored) continue;
    // Asked each time: the last production taken out can take the venue with it.
    const venueId = stored?.venueId ?? (await venueFor(source));

    const first = dates[0] ?? next;
    const last = dates.at(-1) ?? next;
    const theirs =
      wanted && first && last ? await listedByTicketmaster(venueId, production.title, first, last) : undefined;
    if (theirs) result.duplicates++;
    const shown = wanted && !theirs;

    const ahead = current.filter((p) => p.localDate >= today);
    const values = shown && next && {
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
      for (const p of shown || stored ? listed : []) {
        await recordPerformance(tx, {
          source: source.id,
          sourceId: p.id,
          venueId,
          announcementId: shown ? production.id : null,
          localDate: p.localDate,
          localTime: p.localTime?.slice(0, 5) ?? null,
          timeZone: p.timeZone,
          endsAt: p.endsAt,
          status: p.status,
          ticketUrl: p.ticketUrl,
          // When the site last showed it, not when this copied it.
          seenAt: p.lastSeenAt,
        });
      }
      if (shown) await linkSavedShows(tx, production, venueId);
      // Last, because a venue nobody needs is deleted with its last row.
      else result.removed += await takeOut(tx, production.id, theirs);
    });
    if (!shown) continue;
    result.productions++;
    result.performances += ahead.length;
  }
  // The venue's page says where its shows come from, and nothing while they aren't in Discover.
  const [used] = on
    ? await db.select({ id: performances.venueId }).from(performances).where(eq(performances.source, source.id)).limit(1)
    : [];
  await db
    .update(listingReads)
    .set({ venueId: used?.id ?? null, officialUrl: source.indexUrl })
    .where(eq(listingReads.source, source.id));
}

/** Shows saved from it go with the row that takes its place, if there is one. */
async function takeOut(tx: Tx, id: string, replacement?: string): Promise<number> {
  if (replacement) {
    const links = await tx
      .select({ showId: shows.id })
      .from(showAnnouncementLinks)
      .innerJoin(shows, eq(shows.id, showAnnouncementLinks.showId))
      .where(and(eq(showAnnouncementLinks.announcementId, id), hasNoShowFor(tx, replacement)));
    await link(tx, links, replacement);
  }
  return (await tx.delete(announcements).where(eq(announcements.id, id)).returning({ id: announcements.id })).length;
}

/**
 * Taking a row out of Discover drops its links to the shows people saved.
 * When it comes back they are theirs again, or saving would make a second
 * show. One saved without a date has no performance to go by, so the title
 * and the place decide. One with a day but no performance may have been added by
 * hand, and "Remove from Saved" deletes what is linked, so it is left alone.
 * One show each, for the same reason.
 */
async function linkSavedShows(
  tx: Tx,
  production: { id: string; title: string },
  venueId: string,
): Promise<void> {
  const unlinked = await tx
    .selectDistinctOn([shows.userId], { showId: shows.id })
    .from(shows)
    .leftJoin(showAnnouncementLinks, eq(showAnnouncementLinks.showId, shows.id))
    .leftJoin(performances, eq(performances.id, shows.performanceId))
    .where(
      and(
        eq(shows.venueId, venueId),
        isNull(showAnnouncementLinks.showId),
        hasNoShowFor(tx, production.id),
        or(
          eq(performances.announcementId, production.id),
          and(
            isNull(shows.performanceId),
            isNull(shows.date),
            sql`lower(${shows.productionName}) = lower(${production.title})`,
          ),
        ),
      ),
    )
    .orderBy(shows.userId, sql`${shows.performanceId} is null`, shows.createdAt, shows.id);
  await link(tx, unlinked, production.id);
}

async function link(tx: Tx, saved: { showId: string }[], announcementId: string): Promise<void> {
  if (saved.length === 0) return;
  await tx
    .insert(showAnnouncementLinks)
    .values(saved.map(({ showId }) => ({ showId, announcementId })))
    .onConflictDoNothing();
}

/** That the person whose show it is has none linked to the announcement yet. */
function hasNoShowFor(tx: Tx, announcementId: string) {
  const other = alias(shows, 'other_show');
  const taken = alias(showAnnouncementLinks, 'taken_link');
  return notExists(
    tx
      .select({ id: other.id })
      .from(taken)
      .innerJoin(other, eq(other.id, taken.showId))
      .where(and(eq(taken.announcementId, announcementId), eq(other.userId, shows.userId))),
  );
}

/** The venue, by name and city. Its place is in the source, so nothing is looked up. */
async function venueFor({ id, venue, timeZone }: ListingSource): Promise<string> {
  // Where its other productions are, since an admin may have renamed it.
  const [used] = await db.select({ id: performances.venueId }).from(performances).where(eq(performances.source, id)).limit(1);
  if (used) return used.id;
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
