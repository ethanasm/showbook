import { sql } from 'drizzle-orm';
import {
  doublePrecision,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const venues = pgTable(
  'venues',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    stateRegion: text('state_region'),
    country: text('country').notNull(),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    ticketmasterVenueId: text('ticketmaster_venue_id'),
    googlePlaceId: text('google_place_id'),
    photoUrl: text('photo_url'),
    // Who took the Google Places photo in `photo_url`. `photo` repeats the
    // name it belongs to: writers of `photo_url` need not touch this column,
    // because a credit for another photo is ignored and looked up again
    // (packages/api/src/photo-credit.ts).
    photoCredit: jsonb('photo_credit').$type<{
      photo: string;
      author: string | null;
      authorUrl: string | null;
      sourceUrl: string | null;
    }>(),
    // When `latitude`/`longitude` were last written from a Google Places
    // response; null when they came from Ticketmaster, Nominatim or an
    // operator. Google's Places policies allow caching coordinates for 30
    // consecutive calendar days (a place ID may be kept indefinitely), so the
    // nightly venue job re-fetches coordinates stamped longer ago than that.
    googleCoordsAt: timestamp('google_coords_at', { withTimezone: true }),
    // When a Google Places lookup was last attempted for this venue, hit or
    // miss. Venues are shared rows, so one lookup serves every user, and a
    // venue Google cannot resolve is not asked about again on every follow or
    // show save (see `venue-places.ts`).
    placesLookupAt: timestamp('places_lookup_at', { withTimezone: true }),
    // IANA zone, worked out from the coordinates by `fillVenueTimeZones`. Null
    // until then, and for a venue without coordinates.
    timeZone: text('time_zone'),
    // Street address and entry rules, in Ticketmaster's words, and when it was
    // last asked. Shown on the day of a show (`venue-guide.ts`).
    address: text('address'),
    entryGuide: text('entry_guide'),
    guideCheckedAt: timestamp('guide_checked_at', { withTimezone: true }),
    // Asked, with an answer or without, so one with none doesn't hold up the rest.
    guideTriedAt: timestamp('guide_tried_at', { withTimezone: true }),
    // A page that says shows here are outdoors, added by an operator. Without
    // one a show never asks for a weather forecast.
    outdoorSource: text('outdoor_source'),
    scrapeConfig: jsonb('scrape_config'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    // Partial UNIQUE on the external IDs: a single TM venue id / Google
    // place id should map to exactly one row. The IS NOT NULL predicate
    // keeps the constraint from forcing every row to fill the column.
    // matchOrCreateVenue's catch(isUniqueViolation) branch relies on
    // these indexes to fall back to the existing row under a race.
    uniqueIndex('venues_tm_venue_uniq')
      .on(table.ticketmasterVenueId)
      .where(sql`${table.ticketmasterVenueId} IS NOT NULL`),
    uniqueIndex('venues_google_place_uniq')
      .on(table.googlePlaceId)
      .where(sql`${table.googlePlaceId} IS NOT NULL`),
    index('venues_name_city_idx').on(table.name, table.city),
  ]
);
