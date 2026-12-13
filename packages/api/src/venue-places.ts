/**
 * When a venue may be looked up in Google Places, and what a lookup writes.
 *
 * Venues are shared rows: one Places lookup serves every user who ever adds
 * a show there or follows it. The rules, in one place so the five write
 * paths (the matcher, `venues.follow`, `shows.create`, the admin backfills,
 * the nightly venue job) cannot drift apart:
 *
 * - A venue that already has a place ID and coordinates is never looked up
 *   again. Its photo comes from the nightly IDs-only refresh ($0 SKU).
 * - A venue Places was asked about in the last 30 days is not asked again,
 *   hit or miss (`venues.places_lookup_at`). Before this, a venue Google
 *   could not resolve was re-queried on every follow and every show save.
 * - What is stored stays inside Google's Places policies: the place ID
 *   indefinitely, coordinates for at most 30 days (`venues.google_coords_at`
 *   records when Google-sourced coordinates were written; the nightly job
 *   re-fetches the old ones).
 */

import { eq } from 'drizzle-orm';
import { venues, type Database } from '@showbook/db';

import { geocodeVenueDetailed, type GeocodeOutcome } from './geocode';
import { isUniqueViolation } from './pg-errors';

/** How long a Places answer (or miss) for a venue stands before re-asking. */
export const PLACES_LOOKUP_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Google coordinates older than this are re-fetched. A margin under the
 * 30-day cache limit so a venue the nightly job misses once is still inside
 * it the next night.
 */
export const GOOGLE_COORDS_MAX_AGE_MS = 25 * 24 * 60 * 60 * 1000;

export interface VenuePlacesState {
  googlePlaceId: string | null;
  latitude: number | null;
  longitude: number | null;
  placesLookupAt: Date | null;
}

export function needsPlacesLookup(venue: VenuePlacesState, now: Date = new Date()): boolean {
  if (venue.googlePlaceId && venue.latitude != null && venue.longitude != null) return false;
  if (
    venue.placesLookupAt &&
    now.getTime() - venue.placesLookupAt.getTime() < PLACES_LOOKUP_TTL_MS
  ) {
    return false;
  }
  return true;
}

type VenueRow = typeof venues.$inferSelect;

/**
 * The column changes a geocode outcome implies for a venue. Fill-only: an
 * existing value is never overwritten. Returns an empty object when there is
 * nothing to write.
 */
export function venuePatchFromGeocode(
  venue: Pick<
    VenueRow,
    'googlePlaceId' | 'photoUrl' | 'latitude' | 'longitude' | 'stateRegion'
  >,
  outcome: GeocodeOutcome,
  now: Date = new Date(),
): Partial<typeof venues.$inferInsert> {
  const patch: Partial<typeof venues.$inferInsert> = {};
  // Record that Places was asked, unless it was skipped for budget: a venue
  // nobody could afford to look up today should be looked up tomorrow.
  if (!outcome.placesRefused) patch.placesLookupAt = now;

  const geo = outcome.result;
  if (!geo) return patch;

  if (geo.googlePlaceId && !venue.googlePlaceId) patch.googlePlaceId = geo.googlePlaceId;
  if (geo.photoUrl && !venue.photoUrl) patch.photoUrl = geo.photoUrl;
  if (venue.latitude == null || venue.longitude == null) {
    patch.latitude = geo.lat;
    patch.longitude = geo.lng;
    patch.googleCoordsAt = geo.source === 'google' ? now : null;
  }
  if (!venue.stateRegion && geo.stateRegion) patch.stateRegion = geo.stateRegion;
  return patch;
}

/**
 * Look a venue up in Places if the rules above allow it, and persist what
 * came back. Used by the lazy backfills on `venues.follow` and
 * `shows.create`. Charges the current cost actor; a caller that is out of
 * Places budget gets Nominatim coordinates at best and no error.
 */
export async function backfillVenuePlace(db: Database, venueId: string): Promise<void> {
  const [venue] = await db.select().from(venues).where(eq(venues.id, venueId)).limit(1);
  if (!venue || !venue.name || !venue.city) return;
  if (!needsPlacesLookup(venue)) return;

  const outcome = await geocodeVenueDetailed(venue.name, venue.city, venue.stateRegion ?? null);
  const patch = venuePatchFromGeocode(venue, outcome);
  if (Object.keys(patch).length === 0) return;
  try {
    await db.update(venues).set(patch).where(eq(venues.id, venueId));
  } catch (err) {
    // Another venue row already owns this place ID (the partial UNIQUE on
    // google_place_id). Keep the rest of the patch, the lookup stamp above
    // all: without it this venue would be re-queried on every follow.
    if (!isUniqueViolation(err) || !patch.googlePlaceId) throw err;
    const { googlePlaceId: _conflicting, ...rest } = patch;
    await db.update(venues).set(rest).where(eq(venues.id, venueId));
  }
}
