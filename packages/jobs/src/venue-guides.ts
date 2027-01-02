/**
 * Keeps the address and entry rules of venues with a show this week, as
 * Ticketmaster lists them. Runs before the nightly venue photos, and never
 * stops them.
 */

import { db, shows, venues } from '@showbook/db';
import { getVenue, isTmRateLimited, paidWork, venueGuide } from '@showbook/api';
import { child } from '@showbook/observability';
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

const log = child({ component: 'jobs.venue-guides' });

const PER_RUN = 50;
/** Less than a day, so the job finds last night's again. */
const FRESH_MS = 20 * 60 * 60 * 1000;
const DAYS_AHEAD = 7;

export async function refreshVenueGuides(
  now: Date = new Date(),
  fetchVenue: typeof getVenue = getVenue,
): Promise<{ checked: number; changed: number; failed: number }> {
  const result = { checked: 0, changed: 0, failed: 0 };
  let status = 'ok';
  try {
    const paid = await paidWork(db, now);
    const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
    const rows = await db
      .select()
      .from(venues)
      .where(
        and(
          isNotNull(venues.ticketmasterVenueId),
          or(isNull(venues.guideCheckedAt), lt(venues.guideCheckedAt, new Date(now.getTime() - FRESH_MS))),
          inArray(
            venues.id,
            db
              .select({ id: shows.venueId })
              .from(shows)
              .where(
                and(
                  inArray(shows.state, ['watching', 'ticketed']),
                  sql`coalesce(${shows.endDate}, ${shows.date}) >= ${day(-1)}`,
                  sql`${shows.date} <= ${day(DAYS_AHEAD)}`,
                ),
              ),
          ),
          paid?.venue(venues.id),
        ),
      )
      .orderBy(sql`${venues.guideTriedAt} ASC NULLS FIRST`)
      .limit(PER_RUN);
    for (const venue of rows) {
      try {
        await db.update(venues).set({ guideTriedAt: now }).where(eq(venues.id, venue.id));
        const listed = await fetchVenue(venue.ticketmasterVenueId!);
        // Gone from Ticketmaster: what it said last stays, with its old date.
        if (!listed) continue;
        const guide = venueGuide(listed);
        await db.update(venues).set({ ...guide, guideCheckedAt: now }).where(eq(venues.id, venue.id));
        result.checked++;
        if (guide.address !== venue.address || guide.entryGuide !== venue.entryGuide) result.changed++;
      } catch (err) {
        result.failed++;
        if (isTmRateLimited(err)) {
          status = 'rate_limited';
          break;
        }
        log.warn({ event: 'venue.guide.failed', err, venueId: venue.id }, 'Venue guide not read');
      }
    }
  } catch (err) {
    log.error({ event: 'venue.guide.failed', err }, 'Venue guides stopped');
    return { ...result, failed: result.failed + 1 };
  }
  log.info({ event: 'venue.guide.summary', status, ...result }, 'Venue guides read');
  return result;
}
