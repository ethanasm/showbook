// `load-env-local` is a no-op when no .env.local is present (the prod
// container case), so it's safe to import unconditionally even when this
// module is loaded from the registry inside Next.js. Local CLI invocations
// still get their .env.local merged.
import './load-env-local';

import { db, venues } from '@showbook/db';
import { and, asc, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import {
  geocodeVenueDetailed,
  getPlaceLocation,
  getPlacePhoto,
  GOOGLE_COORDS_MAX_AGE_MS,
  isDailyLimitError,
  isUniqueViolation,
  placePhotoColumns,
  PLACES_LOOKUP_TTL_MS,
  venuePatchFromGeocode,
  paidWork,
} from '@showbook/api';
import { child, flushObservability } from '@showbook/observability';

const log = child({ component: 'jobs.backfill-venue-photos' });
const WAIT_MS = 1100;

/**
 * Paid Places calls this job may make per night. It runs with no user behind
 * it, so each call draws on the daily system allowance
 * (`SHOWBOOK_SYSTEM_DAILY_BUDGET_USD`, default $2), which the venue scraper
 * and the health check's preamble share. At list price a place-ID lookup is one
 * autocomplete request plus one Essentials details call ($0.00783) and a
 * coordinate refresh is one Essentials details call ($0.005), so a full run
 * is 40 x $0.00783 + 60 x $0.005 = $0.61.
 *
 * 60 refreshes a night keeps 1,500 venues inside the 25-day refresh cycle.
 */
export const PLACE_ID_LOOKUPS_PER_RUN = 40;
export const COORD_REFRESHES_PER_RUN = 60;

/** Google's limit on how long coordinates from Places may be kept. */
const GOOGLE_COORDS_HARD_LIMIT_MS = 30 * 24 * 60 * 60 * 1000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface BackfillVenuePhotosSummary {
  total: number;
  updated: number;
  missing: number;
  failed: number;
  placeIdResolved: number;
  placeIdMissing: number;
  placeIdFailed: number;
  photoRefreshed: number;
  coordsRefreshed: number;
  coordsDropped: number;
  coordsFailed: number;
}

/**
 * Ask Places about venues that have no place ID (or no coordinates) and have
 * not been asked about in the last 30 days, stalest first, up to
 * `PLACE_ID_LOOKUPS_PER_RUN`. Every attempt is stamped on the row, hit or
 * miss. Before the stamp existed this pass re-queried every unresolved venue
 * every night, at two billable calls each.
 */
async function resolveMissingPlaceIds(now: Date): Promise<{
  resolved: number;
  missing: number;
  failed: number;
}> {
  const staleBefore = new Date(now.getTime() - PLACES_LOOKUP_TTL_MS);
  const paid = await paidWork(db, now);
  const rows = await db
    .select()
    .from(venues)
    .where(
      and(
        or(isNull(venues.googlePlaceId), isNull(venues.latitude), isNull(venues.longitude)),
        or(isNull(venues.placesLookupAt), lt(venues.placesLookupAt, staleBefore)),
        paid?.venue(venues.id),
      ),
    )
    .orderBy(sql`${venues.placesLookupAt} ASC NULLS FIRST`)
    .limit(PLACE_ID_LOOKUPS_PER_RUN);

  let resolved = 0;
  let missing = 0;
  let failed = 0;

  for (const [index, venue] of rows.entries()) {
    if (!venue.name || !venue.city) {
      missing++;
      // Nothing to search on. Stamp it so it leaves the head of the queue.
      await db.update(venues).set({ placesLookupAt: now }).where(eq(venues.id, venue.id));
      continue;
    }
    if (index > 0) await sleep(WAIT_MS);

    try {
      const outcome = await geocodeVenueDetailed(venue.name, venue.city, venue.stateRegion);
      const patch = venuePatchFromGeocode(venue, outcome, now);
      const placeId = patch.googlePlaceId;

      if (Object.keys(patch).length > 0) {
        try {
          await db.update(venues).set(patch).where(eq(venues.id, venue.id));
        } catch (err) {
          // Another row already owns this Place ID. The partial UNIQUE index
          // on `google_place_id` enforces global singularity, and the
          // existing row presumably has the same data. Keep the rest of the
          // patch so the lookup stamp still lands.
          if (!isUniqueViolation(err) || !placeId) throw err;
          const { googlePlaceId: _conflicting, ...rest } = patch;
          await db.update(venues).set(rest).where(eq(venues.id, venue.id));
          missing++;
          log.warn(
            {
              event: 'venue.placeid.conflict',
              venueId: venue.id,
              venueName: venue.name,
              googlePlaceId: placeId,
            },
            'Place ID already linked to another venue; skipping',
          );
          continue;
        }
      }

      if (outcome.placesRefused) {
        // The system allowance or the app's Google Places limit is used up for
        // today. Every further lookup would be refused the same way.
        log.warn(
          { event: 'venue.placeid.daily_limit', attempted: index + 1, total: rows.length },
          'Place ID pass stopped at a daily limit',
        );
        break;
      }

      if (!placeId) {
        missing++;
        log.info(
          { event: 'venue.placeid.missing', venueId: venue.id, venueName: venue.name },
          'Google Places returned no Place ID',
        );
        continue;
      }

      resolved++;
      log.info(
        {
          event: 'venue.placeid.updated',
          venueId: venue.id,
          venueName: venue.name,
          googlePlaceId: placeId,
          hadPhoto: Boolean(patch.photoUrl),
        },
        'Linked venue to Google Place',
      );
    } catch (err) {
      failed++;
      log.error(
        { err, event: 'venue.placeid.failed', venueId: venue.id, venueName: venue.name },
        'Place ID lookup failed',
      );
    }
  }

  return { resolved, missing, failed };
}

/**
 * Keep stored Google coordinates inside Google's caching terms: coordinates
 * from Places may be kept for 30 consecutive calendar days, a place ID
 * indefinitely. Coordinates written more than 25 days ago are re-fetched by
 * place ID, stalest first, up to `COORD_REFRESHES_PER_RUN`. A venue Google
 * no longer answers for by the time its coordinates pass 30 days, or that a
 * daily limit has kept from being refreshed until then, has them removed; the
 * lookup pass above then resolves it again by name.
 */
async function refreshGoogleCoordinates(now: Date): Promise<{
  refreshed: number;
  dropped: number;
  failed: number;
}> {
  let refreshed = 0;
  let dropped = 0;
  let failed = 0;

  // Without a key every call answers null, which must not read as "Google
  // no longer knows this place" (dev, tests).
  if (!process.env.GOOGLE_PLACES_API_KEY) return { refreshed, dropped, failed };

  const dueBefore = new Date(now.getTime() - GOOGLE_COORDS_MAX_AGE_MS);
  const rows = await db
    .select({
      id: venues.id,
      name: venues.name,
      googlePlaceId: venues.googlePlaceId,
      googleCoordsAt: venues.googleCoordsAt,
    })
    .from(venues)
    .where(and(isNotNull(venues.googlePlaceId), lt(venues.googleCoordsAt, dueBefore)))
    .orderBy(asc(venues.googleCoordsAt))
    .limit(COORD_REFRESHES_PER_RUN);

  // Past the 30-day limit after several nightly attempts: remove the
  // coordinates and clear the lookup stamp so the venue is resolved again by
  // name on the next run.
  const dropIfTooOld = async (venue: (typeof rows)[number]): Promise<boolean> => {
    if (!venue.googleCoordsAt) return false;
    if (now.getTime() - venue.googleCoordsAt.getTime() < GOOGLE_COORDS_HARD_LIMIT_MS) return false;
    await db
      .update(venues)
      .set({ latitude: null, longitude: null, googleCoordsAt: null, placesLookupAt: null })
      .where(eq(venues.id, venue.id));
    dropped++;
    log.warn(
      { event: 'venue.coords.dropped', venueId: venue.id, venueName: venue.name },
      'Removed Google coordinates that could not be refreshed within 30 days',
    );
    return true;
  };

  for (const [index, venue] of rows.entries()) {
    if (!venue.googlePlaceId || !venue.googleCoordsAt) continue;
    if (index > 0) await sleep(WAIT_MS);

    try {
      const location = await getPlaceLocation(venue.googlePlaceId);
      if (location) {
        await db
          .update(venues)
          .set({
            latitude: location.latitude,
            longitude: location.longitude,
            googleCoordsAt: now,
          })
          .where(eq(venues.id, venue.id));
        refreshed++;
        continue;
      }

      failed++;
      if (!(await dropIfTooOld(venue))) {
        log.warn(
          { event: 'venue.coords.refresh_failed', venueId: venue.id, venueName: venue.name },
          'Google returned no location for a stored place ID; will retry',
        );
      }
    } catch (err) {
      if (isDailyLimitError(err)) {
        log.warn(
          { event: 'venue.coords.daily_limit', attempted: index, total: rows.length },
          'Coordinate refresh stopped at a daily limit',
        );
        // The 30 days don't wait for tomorrow's money.
        for (const rest of rows.slice(index)) await dropIfTooOld(rest);
        break;
      }
      failed++;
      log.error(
        { err, event: 'venue.coords.failed', venueId: venue.id, venueName: venue.name },
        'Coordinate refresh failed',
      );
    }
  }

  return { refreshed, dropped, failed };
}

export async function runBackfillVenuePhotos(): Promise<BackfillVenuePhotosSummary> {
  const now = new Date();
  // Coordinates first: staying inside the caching terms outranks linking
  // more venues when the system allowance cannot cover both.
  const coordsSummary = await refreshGoogleCoordinates(now);
  const placeIdSummary = await resolveMissingPlaceIds(now);

  // Photo pass: every venue with a Place ID. We refresh even rows that
  // already have a photoUrl because Google rotates the per-photo resource
  // name (~daily in practice) — stale names cause the venue-photo proxy to
  // 502 and RemoteImage falls back to the initials placeholder. We only
  // write when the resource name actually changes.
  //
  // This pass MUST stay on getPlacePhoto (field mask `photos` only →
  // Google's free "Essentials IDs Only" SKU). Using getPlaceDetails here
  // bills every one of these nightly calls at the Pro SKU — full-corpus ×
  // 30 nights blew past the 5k/month free tier and cost ~$10/day in
  // 2026-06.
  const rows = await db
    .select({
      id: venues.id,
      name: venues.name,
      googlePlaceId: venues.googlePlaceId,
      photoUrl: venues.photoUrl,
      photoCredit: venues.photoCredit,
    })
    .from(venues)
    .where(isNotNull(venues.googlePlaceId));

  let updated = 0;
  let refreshed = 0;
  let missing = 0;
  let failed = 0;

  for (const [index, venue] of rows.entries()) {
    if (!venue.googlePlaceId) continue;
    if (index > 0) await sleep(WAIT_MS);

    try {
      const photo = await getPlacePhoto(venue.googlePlaceId);
      if (!photo) {
        missing++;
        log.info({ event: 'venue.photo.missing', venueId: venue.id, venueName: venue.name }, 'No photo on Place');
        continue;
      }

      // The photographer is stored with the name, so a row that has the name
      // but not yet its credit is written too.
      if (photo.name === venue.photoUrl && venue.photoCredit?.photo === photo.name) continue;

      await db
        .update(venues)
        .set(placePhotoColumns(photo))
        .where(eq(venues.id, venue.id));

      if (venue.photoUrl == null) {
        updated++;
        log.info({ event: 'venue.photo.updated', venueId: venue.id, venueName: venue.name }, 'Updated venue photo');
      } else {
        refreshed++;
        log.info(
          { event: 'venue.photo.refreshed', venueId: venue.id, venueName: venue.name },
          'Refreshed stale venue photo resource name',
        );
      }
    } catch (err) {
      failed++;
      log.error({ err, event: 'venue.photo.failed', venueId: venue.id, venueName: venue.name }, 'Photo lookup failed');
    }
  }

  const summary: BackfillVenuePhotosSummary = {
    total: rows.length,
    updated,
    missing,
    failed,
    placeIdResolved: placeIdSummary.resolved,
    placeIdMissing: placeIdSummary.missing,
    placeIdFailed: placeIdSummary.failed,
    photoRefreshed: refreshed,
    coordsRefreshed: coordsSummary.refreshed,
    coordsDropped: coordsSummary.dropped,
    coordsFailed: coordsSummary.failed,
  };

  log.info({ event: 'venue.photo.done', ...summary }, 'Backfill complete');

  return summary;
}

const isMain =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  import.meta.url === `file://${process.argv[1]}`;

if (isMain) {
  runBackfillVenuePhotos()
    .then(async () => {
      await flushObservability();
      process.exit(0);
    })
    .catch(async (err) => {
      log.error({ err, event: 'venue.photo.fatal' }, 'Backfill failed');
      await flushObservability();
      process.exit(1);
    });
}
