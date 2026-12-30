import { db } from '@showbook/db';
import { venues } from '@showbook/db';
import { eq, and, sql } from 'drizzle-orm';
import { geocodeVenueDetailed } from './geocode';
import { isUniqueViolation } from './pg-errors';
import { needsPlacesLookup, venuePatchFromGeocode } from './venue-places';
import { searchVenues } from './ticketmaster';
import { child } from '@showbook/observability';
import { currentCostActor } from './cost-actor';

const log = child({ component: 'api.venue-matcher' });

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface VenueInput {
  name: string;
  city: string;
  stateRegion?: string;
  country?: string;
  tmVenueId?: string;
  lat?: number;
  lng?: number;
  googlePlaceId?: string;
  photoUrl?: string;
  /**
   * True when `lat`/`lng` came from a Google Places response (the Add form's
   * place picker). Stamps `venues.google_coords_at` so the 30-day refresh
   * knows about them.
   */
  googleCoords?: boolean;
  /**
   * Set by the Discover ingest. When the ingest was triggered by a user
   * (a region pick, a follow, a Spotify import) the venue is saved without
   * asking Google Places, and `places_lookup_at` stays null so the nightly
   * venue job looks it up on the system allowance. Without this, an ingest
   * the user never sees spends their Places budget (20 details calls a day)
   * on Ticketmaster venues, and their own venue search is refused until
   * midnight UTC. A system-run ingest (the nightly cron) is not affected.
   */
  deferPlacesForUser?: boolean;
}

/** True when this venue's Places lookup is left for the nightly venue job. */
function placesDeferred(input: VenueInput): boolean {
  return input.deferPlacesForUser === true && currentCostActor().kind === 'user';
}

export interface VenueMatchResult {
  venue: typeof venues.$inferSelect;
  candidates?: (typeof venues.$inferSelect)[];
  created: boolean;
}

// ---------------------------------------------------------------------------
// matchOrCreateVenue
// ---------------------------------------------------------------------------

export async function matchOrCreateVenue(
  input: VenueInput,
): Promise<VenueMatchResult> {
  // Validate at the boundary so empty/whitespace-only inputs from upstream
  // (e.g. TM events with a missing venue name like the Düsseldorf 2026-04-30
  // discover-ingest crash) fail with a clear typed error instead of being
  // interpolated into `lower(${input.name})` and producing the cryptic
  // Postgres `function lower() does not exist`. Callers that may produce
  // empty values (discover-ingest in particular) must skip + log first.
  if (!input.name || input.name.trim().length === 0) {
    throw new Error('matchOrCreateVenue: input.name is required (got empty/blank string)');
  }
  if (!input.city || input.city.trim().length === 0) {
    throw new Error('matchOrCreateVenue: input.city is required (got empty/blank string)');
  }

  // 1. TM venue ID match
  if (input.tmVenueId) {
    const [existing] = await db
      .select()
      .from(venues)
      .where(eq(venues.ticketmasterVenueId, input.tmVenueId))
      .limit(1);

    if (existing) {
      const updated = await maybeUpdate(existing, input, true);
      return { venue: updated, created: false };
    }
  }

  // 2. Google Place ID match
  if (input.googlePlaceId) {
    const [existing] = await db
      .select()
      .from(venues)
      .where(eq(venues.googlePlaceId, input.googlePlaceId))
      .limit(1);

    if (existing) {
      const updated = await maybeUpdate(existing, input, true);
      return { venue: updated, created: false };
    }
  }

  // 3. Exact name+city match (case-insensitive)
  const nameCityMatches = await db
    .select()
    .from(venues)
    .where(
      and(
        sql`lower(${venues.name}) = lower(${input.name})`,
        sql`lower(${venues.city}) = lower(${input.city})`,
      ),
    );

  if (nameCityMatches.length === 1) {
    const updated = await maybeUpdate(nameCityMatches[0], input);
    return { venue: updated, created: false };
  }

  if (nameCityMatches.length > 1) {
    return {
      venue: nameCityMatches[0],
      candidates: nameCityMatches,
      created: false,
    };
  }

  // 3b. Normalized-name match within the same city. TM's `searchVenues`
  // endpoint returns one venue id (looks like a "master" venue) while the
  // event payload's `_embedded.venues[0].id` is often a different id with
  // a city-suffixed name like "Orpheum Theatre-San Francisco" vs the
  // search-side "Orpheum Theatre". Without this, the TM-id step misses,
  // exact name+city misses, and we create a duplicate. Compare on a name
  // with the trailing city qualifier stripped.
  const strippedInput = stripCitySuffix(input.name, input.city);
  if (strippedInput && strippedInput.toLowerCase() !== input.name.toLowerCase()) {
    const [existing] = await db
      .select()
      .from(venues)
      .where(
        and(
          sql`lower(${venues.name}) = lower(${strippedInput})`,
          sql`lower(${venues.city}) = lower(${input.city})`,
        ),
      )
      .limit(1);
    if (existing) {
      const updated = await maybeUpdate(existing, input);
      return { venue: updated, created: false };
    }
  }
  // Reverse direction: input has the short name, an existing row has the
  // city-suffixed long name.
  const samCityVenues = await db
    .select()
    .from(venues)
    .where(sql`lower(${venues.city}) = lower(${input.city})`);
  const reverse = samCityVenues.find(
    (v) => stripCitySuffix(v.name, input.city).toLowerCase() === input.name.toLowerCase(),
  );
  if (reverse) {
    const updated = await maybeUpdate(reverse, input);
    return { venue: updated, created: false };
  }

  // 4. Create new venue — resolve external metadata BEFORE the transaction
  // so we don't hold the advisory lock while waiting on Google/TM.
  let lat = input.lat ?? null;
  let lng = input.lng ?? null;
  let stateRegion = input.stateRegion ?? null;
  let country = input.country ?? 'US';
  let tmVenueId = input.tmVenueId ?? null;
  let googlePlaceId = input.googlePlaceId ?? null;
  let photoUrl = input.photoUrl ?? null;
  // Canonical name from an external source (TM > Google). Gmail-extracted
  // venue names are often verbose ("The Beacon Theatre @ Beacon Theater
  // (NY)"); when we can resolve the venue against TM or Google Places,
  // prefer their cleaner display name on insert.
  let canonicalName: string | null = null;

  // Run the Google Places lookup whenever we're missing coordinates OR a
  // place id. Ticketmaster events ship lat/lng but no Place ID; without
  // this, TM-ingested venues are saved with `googlePlaceId = null` and
  // never get a hero photo. We keep TM's lat/lng when present and only
  // adopt Google's lat/lng when ours are null.
  //
  // The lookup is charged to the current cost actor (the user adding the
  // show, or the system allowance for an ingest job). An actor that is out
  // of Places budget gets Nominatim coordinates at best; the row is then
  // left unstamped so the nightly venue job asks Places about it later.
  const now = new Date();
  let googleCoordsAt: Date | null = input.googleCoords && lat != null ? now : null;
  let placesLookupAt: Date | null = googlePlaceId ? now : null;
  if ((lat == null || googlePlaceId == null) && input.name && input.city && !placesDeferred(input)) {
    try {
      const outcome = await geocodeVenueDetailed(input.name, input.city, stateRegion);
      if (!outcome.placesRefused) placesLookupAt = now;
      const geo = outcome.result;
      if (geo) {
        if (lat == null) {
          lat = geo.lat;
          lng = geo.lng;
          googleCoordsAt = geo.source === 'google' ? now : null;
        }
        if (!stateRegion && geo.stateRegion) stateRegion = geo.stateRegion;
        if (geo.country) country = geo.country;
        if (!googlePlaceId && geo.googlePlaceId) googlePlaceId = geo.googlePlaceId;
        if (!photoUrl && geo.photoUrl) photoUrl = geo.photoUrl;
        if (geo.name) canonicalName = geo.name;
      }
    } catch (err) {
      log.warn(
        {
          err,
          event: 'venue_matcher.geocode.failed',
          name: input.name,
          city: input.city,
          stateRegion: stateRegion ?? null,
        },
        'geocodeVenue threw; saving venue without coordinates/Place ID',
      );
    }
  }

  if (!tmVenueId && input.name && input.city) {
    const found = await findTmVenue(input.name, input.city, stateRegion);
    if (found) {
      tmVenueId = found.id;
      // TM is our primary venue source — its name overrides Google's.
      canonicalName = found.name;
    }
  }

  // Prefer the canonical name from TM/Google over the (often verbose)
  // input name. Falls back to input.name when neither source returned
  // something usable.
  const venueName =
    canonicalName && canonicalName.trim().length > 0 ? canonicalName : input.name;

  // If the canonical name differs from the input, the outer name+city
  // SELECTs (steps 3 / 3b) didn't have a chance to match against it.
  // Look once more before we lock + insert so two import paths that
  // converge on the same TM/Google venue under different verbose Gmail
  // names don't end up inserting twice. (Race-safety still relies on
  // the partial UNIQUE on tmVenueId/googlePlaceId.)
  if (venueName !== input.name) {
    const [existing] = await db
      .select()
      .from(venues)
      .where(
        and(
          sql`lower(${venues.name}) = lower(${venueName})`,
          sql`lower(${venues.city}) = lower(${input.city})`,
        ),
      )
      .limit(1);
    if (existing) {
      const updated = await maybeUpdate(existing, {
        ...input,
        tmVenueId: tmVenueId ?? input.tmVenueId,
        googlePlaceId: googlePlaceId ?? input.googlePlaceId,
        lat: input.lat ?? lat ?? undefined,
        lng: input.lng ?? lng ?? undefined,
        photoUrl: input.photoUrl ?? photoUrl ?? undefined,
        stateRegion: input.stateRegion ?? stateRegion ?? undefined,
      });
      return { venue: updated, created: false };
    }
  }

  // Re-check + insert under an advisory lock keyed on lower(name)+lower(city)
  // so two concurrent requests for the same venue serialize. Without the
  // lock both would miss the SELECT above and both would INSERT, creating a
  // duplicate global row.
  return await db.transaction(async (tx) => {
    const lockKey = `${venueName.trim().toLowerCase()}|${input.city.trim().toLowerCase()}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const [recheck] = await tx
      .select()
      .from(venues)
      .where(
        and(
          sql`lower(${venues.name}) = lower(${venueName})`,
          sql`lower(${venues.city}) = lower(${input.city})`,
        ),
      )
      .limit(1);
    if (recheck) {
      return { venue: recheck, created: false };
    }

    // Defense-in-depth: if we're about to create a new venue with a TM id
    // but a same-city venue already exists with a similar name (one is a
    // prefix of the other after stripping the city suffix), log a warning
    // so we can detect TM parent/sub-venue id splits in production and
    // catch follow-on dedup bugs without waiting for users to report
    // "0 shows". See plan: `venue_matcher.tm_id_mismatch`.
    if (tmVenueId) {
      const sameCity = await tx
        .select({ id: venues.id, name: venues.name, tmId: venues.ticketmasterVenueId })
        .from(venues)
        .where(sql`lower(${venues.city}) = lower(${input.city})`);
      const inputStripped = stripCitySuffix(venueName, input.city).toLowerCase();
      const inputLower = venueName.toLowerCase();
      const similar = sameCity.find((v) => {
        const vStripped = stripCitySuffix(v.name, input.city).toLowerCase();
        const vLower = v.name.toLowerCase();
        return (
          vStripped === inputLower ||
          vLower === inputStripped ||
          (vStripped.length >= 3 && inputStripped.length >= 3 && vStripped === inputStripped)
        );
      });
      if (similar) {
        log.warn(
          {
            event: 'venue_matcher.tm_id_mismatch',
            city: input.city,
            newName: venueName,
            newTmVenueId: tmVenueId,
            existingVenueId: similar.id,
            existingName: similar.name,
            existingTmVenueId: similar.tmId,
          },
          'Creating venue with new TM id beside same-city venue with similar name',
        );
      }
    }

    try {
      // Wrap the INSERT in a savepoint (nested tx) so a unique-violation
      // doesn't poison the outer transaction. Without this, the SELECT in
      // the catch block would fail with 25P02 ("current transaction is
      // aborted") and we couldn't recover.
      const [created] = await tx.transaction(async (sp) =>
        sp
          .insert(venues)
          .values({
            name: venueName,
            city: input.city,
            stateRegion,
            country,
            ticketmasterVenueId: tmVenueId,
            latitude: lat,
            longitude: lng,
            googlePlaceId,
            photoUrl,
            googleCoordsAt,
            placesLookupAt,
          })
          .returning(),
      );
      return { venue: created, created: true };
    } catch (err) {
      // External-ID unique-violation. Fires when two concurrent calls have
      // different name+city (so they hold different advisory locks and
      // both pass the recheck) but resolve to the same TM/Google id —
      // the partial UNIQUE index on those columns rejects the second
      // INSERT with 23505. Fall back to the existing row.
      if (isUniqueViolation(err)) {
        if (tmVenueId) {
          const [existing] = await tx
            .select()
            .from(venues)
            .where(eq(venues.ticketmasterVenueId, tmVenueId))
            .limit(1);
          if (existing) return { venue: existing, created: false };
        }
        if (googlePlaceId) {
          const [existing] = await tx
            .select()
            .from(venues)
            .where(eq(venues.googlePlaceId, googlePlaceId))
            .limit(1);
          if (existing) return { venue: existing, created: false };
        }
      }
      throw err;
    }
  });
}

export { isUniqueViolation };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const US_STATE_CODES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA',
  colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA',
  hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD',
  massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO',
  montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ',
  'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND',
  ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT',
  vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV',
  wisconsin: 'WI', wyoming: 'WY', 'district of columbia': 'DC',
  ontario: 'ON', quebec: 'QC', 'british columbia': 'BC', alberta: 'AB',
  manitoba: 'MB', saskatchewan: 'SK', 'nova scotia': 'NS', 'new brunswick': 'NB',
  'prince edward island': 'PE', 'newfoundland and labrador': 'NL',
};

export function toStateCode(stateRegion: string | undefined | null): string | undefined {
  if (!stateRegion) return undefined;
  if (stateRegion.length === 2) return stateRegion.toUpperCase();
  return US_STATE_CODES[stateRegion.toLowerCase()];
}

/**
 * Strip a trailing city qualifier from a venue name. Handles the patterns
 * TM uses on event-side venue payloads: "Name-City", "Name - City",
 * "Name, City", "Name (City)", "Name at City". Case-insensitive on the
 * city portion. Returns the input unchanged when no suffix is found.
 */
export function stripCitySuffix(name: string, city: string): string {
  if (!name || !city) return name;
  const trimmed = name.trim();
  const escaped = city.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `\\s*(?:[-—,]\\s*|\\s+at\\s+|\\s*\\(\\s*)${escaped}\\)?\\s*$`,
    'i',
  );
  const stripped = trimmed.replace(re, '').trim();
  return stripped.length >= 3 ? stripped : trimmed;
}

export function venueNameVariants(name: string): string[] {
  const variants: string[] = [name];
  // Google Places often appends " at <parent>" or " - <org>". Use indexOf
  // rather than regex to avoid REDOS on adversarial inputs that repeat the
  // separator. The `idx + sep.length < ...` guard mirrors the original
  // `.+$` requirement that at least one character follow the separator.
  let stripped = name;
  const lower = stripped.toLowerCase();
  const atIdx = lower.indexOf(' at ');
  if (atIdx > 0 && atIdx + 4 < stripped.length) {
    stripped = stripped.slice(0, atIdx);
  }
  const dashIdx = stripped.indexOf(' - ');
  if (dashIdx > 0 && dashIdx + 3 < stripped.length) {
    stripped = stripped.slice(0, dashIdx);
  }
  if (stripped !== name && stripped.length >= 3) variants.push(stripped);
  return variants;
}

/**
 * Look up a venue on Ticketmaster, returning the canonical id and name
 * when a match is found. Used by `matchOrCreateVenue` to (a) populate
 * `ticketmasterVenueId` on insert and (b) replace verbose Gmail-extracted
 * names with TM's cleaner display name.
 */
export async function findTmVenue(
  name: string,
  city: string,
  stateRegion?: string | null,
): Promise<{ id: string; name: string } | null> {
  const cityLower = city.toLowerCase().split(',')[0].trim();
  const stateCode = toStateCode(stateRegion);

  for (const variant of venueNameVariants(name)) {
    try {
      const tmResults = await searchVenues({
        keyword: variant,
        stateCode,
        size: 10,
      });
      const match = tmResults.find((v) => {
        const tmCity = v.city?.name?.toLowerCase() ?? '';
        return tmCity.includes(cityLower) || cityLower.includes(tmCity);
      });
      if (match) return { id: match.id, name: match.name };
    } catch (err) {
      log.warn({ err, event: 'venue_matcher.tm_lookup.failed' }, 'TM venue lookup failed');
      return null;
    }
  }
  return null;
}

/**
 * Back-compat wrapper for callers that only need the id (e.g. the admin
 * backfill cron and `maybeUpdate`'s "fill in missing TM id" branch).
 */
export async function findTmVenueId(
  name: string,
  city: string,
  stateRegion?: string | null,
): Promise<string | null> {
  const found = await findTmVenue(name, city, stateRegion);
  return found?.id ?? null;
}

async function maybeUpdate(
  existing: typeof venues.$inferSelect,
  input: VenueInput,
  /**
   * True only when `existing` was found by its external ID (the TM venue id
   * or Google Place id branches in `matchOrCreateVenue`). The name/fuzzy
   * branches (exact name+city, the city-suffix strip, the reverse strip, the
   * canonical-name recheck) pass false — they match on name, not ID, so the
   * incoming name is not authoritative for `existing` and must never overwrite
   * its canonical name. Must be an explicit argument rather than inferred from
   * `input.tmVenueId`, because the fuzzy branches are reached with a TM id set.
   */
  matchedByExternalId = false,
): Promise<typeof venues.$inferSelect> {
  const updates: Partial<Record<string, unknown>> = {};

  // Heal a squatted canonical name. When this venue was matched by its
  // external ID (so `matchedByExternalId`), a differing incoming name comes
  // from the external source (the Add place picker / TM ingest) and is more
  // trustworthy than a name an earlier caller may have squatted by pairing a
  // real ID with bogus free-text. Strip any trailing city qualifier first so
  // a TM event-side name ("Orpheum Theatre-San Francisco") doesn't replace the
  // clean master name ("Orpheum Theatre"). Per-user preferences live in
  // `user_venue_names` (venues.rename), so this only moves the shared default.
  const trimmedName = input.name?.trim();
  const healedName = trimmedName
    ? stripCitySuffix(trimmedName, input.city).trim()
    : undefined;
  if (
    matchedByExternalId &&
    healedName &&
    existing.name.trim().toLowerCase() !== healedName.toLowerCase()
  ) {
    updates.name = healedName;
    log.info(
      {
        event: 'venue.name.healed',
        venueId: existing.id,
        oldName: existing.name,
        newName: healedName,
      },
      'Venue canonical name updated from external-ID match',
    );
  }

  if (input.tmVenueId && !existing.ticketmasterVenueId) {
    updates.ticketmasterVenueId = input.tmVenueId;
  }
  if (input.lat != null && existing.latitude == null) {
    updates.latitude = input.lat;
  }
  if (input.lng != null && existing.longitude == null) {
    updates.longitude = input.lng;
  }
  if (input.lat != null && existing.latitude == null && input.googleCoords) {
    updates.googleCoordsAt = new Date();
  }
  // Missing coordinates and the caller has none: ask a geocoder, but only if
  // Places has not already been asked about this venue recently (shared row,
  // one lookup serves everyone; see venue-places.ts).
  if (
    existing.latitude == null &&
    input.lat == null &&
    needsPlacesLookup(existing) &&
    !placesDeferred(input)
  ) {
    try {
      const outcome = await geocodeVenueDetailed(
        existing.name,
        existing.city,
        existing.stateRegion ?? input.stateRegion ?? null,
      );
      Object.assign(updates, venuePatchFromGeocode(existing, outcome));
      if (!existing.country && outcome.result?.country) updates.country = outcome.result.country;
    } catch (err) {
      log.warn(
        {
          err,
          event: 'venue_matcher.geocode_update.failed',
          name: existing.name,
          city: existing.city,
        },
        'geocodeVenue threw during maybeUpdate; leaving fields unchanged',
      );
    }
  }
  if (input.googlePlaceId && !existing.googlePlaceId) {
    updates.googlePlaceId = input.googlePlaceId;
  }
  if (input.photoUrl && !existing.photoUrl) {
    updates.photoUrl = input.photoUrl;
  }
  if (input.stateRegion && !existing.stateRegion) {
    updates.stateRegion = input.stateRegion;
  }

  if (!existing.ticketmasterVenueId && !input.tmVenueId) {
    const stateForTm = (updates.stateRegion as string | undefined) ?? input.stateRegion ?? existing.stateRegion;
    const tmId = await findTmVenueId(existing.name, existing.city, stateForTm);
    if (tmId) updates.ticketmasterVenueId = tmId;
  }

  if (Object.keys(updates).length === 0) {
    return existing;
  }

  const [updated] = await db
    .update(venues)
    .set(updates)
    .where(eq(venues.id, existing.id))
    .returning();

  return updated ?? existing;
}
