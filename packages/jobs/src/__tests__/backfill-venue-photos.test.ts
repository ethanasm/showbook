/**
 * Unit tests for runBackfillVenuePhotos: the nightly job's three passes
 * (coordinate refresh, place-ID lookup, free photo refresh), what each one
 * writes, and where each one stops.
 *
 * Google is mocked at the `@showbook/api` boundary and the DB is a minimal
 * drizzle-shaped fake, the same pattern as backfill-show-ticket-urls.test.ts.
 * What a Places call costs and who it is charged to is covered in
 * packages/api (spend.test.ts, google-places.test.ts).
 */

import { describe, it, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

import { DailyLimitError, isDailyLimitError } from '../../../api/src/daily-limit';

const DAY_MS = 24 * 60 * 60 * 1000;

interface GeoResult {
  lat: number;
  lng: number;
  source: 'google' | 'nominatim';
  googlePlaceId?: string | null;
  photoUrl?: string | null;
  stateRegion?: string | null;
}
type GeoOutcome = { result: GeoResult | null; placesRefused: boolean };

interface Script {
  /** One result set per `db.select()`, in the order the job issues them. */
  selects: unknown[][];
  updates: Array<{ id: string; vals: Record<string, unknown> }>;
  /** Return an error to make that update reject. */
  failUpdate: ((id: string, vals: Record<string, unknown>) => Error | undefined) | null;
  geocode: Record<string, GeoOutcome | Error>;
  location: Record<string, { latitude: number; longitude: number } | null | Error>;
  photoName: Record<string, string | null | Error>;
  calls: string[];
}

const SCRIPT: Script = {
  selects: [],
  updates: [],
  failUpdate: null,
  geocode: {},
  location: {},
  photoName: {},
  calls: [],
};

function reset(opts: Partial<Script> = {}): void {
  SCRIPT.selects = opts.selects ?? [];
  SCRIPT.updates = [];
  SCRIPT.failUpdate = opts.failUpdate ?? null;
  SCRIPT.geocode = opts.geocode ?? {};
  SCRIPT.location = opts.location ?? {};
  SCRIPT.photoName = opts.photoName ?? {};
  SCRIPT.calls = [];
}

const VENUES_TABLE = {
  __table: 'venues',
  id: 'venues.id',
  name: 'venues.name',
  googlePlaceId: 'venues.google_place_id',
  latitude: 'venues.latitude',
  longitude: 'venues.longitude',
  photoUrl: 'venues.photo_url',
  photoCredit: 'venues.photo_credit',
  placesLookupAt: 'venues.places_lookup_at',
  googleCoordsAt: 'venues.google_coords_at',
};

function knownIds(): Set<string> {
  const ids = new Set<string>();
  for (const rows of ALL_ROWS) for (const r of rows) ids.add((r as { id: string }).id);
  return ids;
}
let ALL_ROWS: unknown[][] = [];

function findKnownId(predicate: unknown): string | undefined {
  const known = knownIds();
  const seen = new Set<unknown>();
  function walk(node: unknown): string | undefined {
    if (typeof node === 'string') return known.has(node) ? node : undefined;
    if (!node || typeof node !== 'object' || seen.has(node)) return undefined;
    seen.add(node);
    for (const v of Array.isArray(node) ? node : Object.values(node)) {
      const found = walk(v);
      if (found) return found;
    }
    return undefined;
  }
  return walk(predicate);
}

function selectChain() {
  const rows = SCRIPT.selects.shift();
  if (!rows) throw new Error('unexpected db.select(): no scripted result left');
  const chain = {
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    then: (resolve: (v: unknown[]) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve, reject),
  };
  return chain;
}

const fakeDb = {
  select: (_cols?: unknown) => ({ from: (_table: unknown) => selectChain() }),
  update: (_table: unknown) => ({
    set: (vals: Record<string, unknown>) => ({
      where: (predicate: unknown) => {
        const id = findKnownId(predicate) ?? 'unknown';
        const err = SCRIPT.failUpdate?.(id, vals);
        if (err) return Promise.reject(err);
        SCRIPT.updates.push({ id, vals });
        return Promise.resolve();
      },
    }),
  }),
};

mock.module('@showbook/db', {
  namedExports: { db: fakeDb, venues: VENUES_TABLE },
});

function scripted<T>(table: Record<string, T | Error>, key: string, fallback: T): T {
  const next = key in table ? table[key] : fallback;
  if (next instanceof Error) throw next;
  return next as T;
}

mock.module('@showbook/api', {
  namedExports: {
    paidWork: async () => null,
    PLACES_LOOKUP_TTL_MS: 30 * DAY_MS,
    GOOGLE_COORDS_MAX_AGE_MS: 25 * DAY_MS,
    isDailyLimitError,
    isUniqueViolation: (err: unknown) => (err as { code?: string } | null)?.code === '23505',
    geocodeVenueDetailed: async (name: string) => {
      SCRIPT.calls.push(`geocode:${name}`);
      return scripted<GeoOutcome>(SCRIPT.geocode, name, { result: null, placesRefused: false });
    },
    getPlaceLocation: async (placeId: string) => {
      SCRIPT.calls.push(`location:${placeId}`);
      return scripted(SCRIPT.location, placeId, null);
    },
    getPlacePhoto: async (placeId: string) => {
      SCRIPT.calls.push(`photo:${placeId}`);
      const name = scripted(SCRIPT.photoName, placeId, null);
      return name && { name, author: 'Ana', authorUrl: null, sourceUrl: null };
    },
    placePhotoColumns: (photo: { name: string; author: string }) => ({
      photoUrl: photo.name,
      photoCredit: { photo: photo.name, author: photo.author },
    }),
    // Inlined to mirror `venuePatchFromGeocode` in packages/api/src/
    // venue-places.ts (mock.module replaces the whole boundary). The real
    // function is tested in packages/api venue-places.test.ts.
    venuePatchFromGeocode: (
      venue: {
        googlePlaceId: string | null;
        photoUrl: string | null;
        latitude: number | null;
        longitude: number | null;
        stateRegion: string | null;
      },
      outcome: GeoOutcome,
      now: Date,
    ) => {
      const patch: Record<string, unknown> = {};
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
    },
  },
});

const logged: Array<{ level: string; event?: string }> = [];
function record(level: string) {
  return (fields: { event?: string }) => {
    logged.push({ level, event: fields?.event });
  };
}
mock.module('@showbook/observability', {
  namedExports: {
    child: () => ({
      info: record('info'),
      warn: record('warn'),
      error: record('error'),
      child() {
        return this;
      },
    }),
    flushObservability: async () => {},
  },
});

function events(level: string): string[] {
  return logged.filter((l) => l.level === level).map((l) => l.event ?? '');
}

function unresolved(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    city: 'Seattle',
    stateRegion: null,
    googlePlaceId: null,
    photoUrl: null,
    latitude: null,
    longitude: null,
    placesLookupAt: null,
    ...over,
  };
}

/** Script the job's selects in the order it runs them. */
function scriptRun(opts: {
  coords?: unknown[];
  placeIds?: unknown[];
  photos?: unknown[];
  rest?: Partial<Script>;
}): void {
  const selects: unknown[][] = [];
  if (process.env.GOOGLE_PLACES_API_KEY) selects.push(opts.coords ?? []);
  selects.push(opts.placeIds ?? [], opts.photos ?? []);
  ALL_ROWS = selects.map((rows) => [...rows]);
  reset({ ...opts.rest, selects });
}

let mod: typeof import('../backfill-venue-photos');
const realSetTimeout = globalThis.setTimeout;
const savedKey = process.env.GOOGLE_PLACES_API_KEY;

before(async () => {
  // The job waits 1.1 s between rows. Make the waits immediate.
  globalThis.setTimeout = ((fn: () => void) =>
    realSetTimeout(fn, 0)) as unknown as typeof globalThis.setTimeout;
  mod = await import('../backfill-venue-photos');
});

after(() => {
  globalThis.setTimeout = realSetTimeout;
  if (savedKey === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
  else process.env.GOOGLE_PLACES_API_KEY = savedKey;
});

beforeEach(() => {
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';
  logged.length = 0;
});

describe('runBackfillVenuePhotos', () => {
  it('caps its paid calls at 40 lookups and 60 refreshes a run', () => {
    assert.equal(mod.PLACE_ID_LOOKUPS_PER_RUN, 40);
    assert.equal(mod.COORD_REFRESHES_PER_RUN, 60);
  });

  it('with nothing to do reports zeros and writes nothing', async () => {
    scriptRun({});
    const summary = await mod.runBackfillVenuePhotos();
    assert.deepEqual(summary, {
      total: 0,
      updated: 0,
      missing: 0,
      failed: 0,
      placeIdResolved: 0,
      placeIdMissing: 0,
      placeIdFailed: 0,
      photoRefreshed: 0,
      coordsRefreshed: 0,
      coordsDropped: 0,
      coordsFailed: 0,
    });
    assert.equal(SCRIPT.updates.length, 0);
    assert.deepEqual(events('info'), ['venue.photo.done']);
  });

  it('without an API key skips the coordinate refresh: a null answer must not read as "Google forgot this place"', async () => {
    delete process.env.GOOGLE_PLACES_API_KEY;
    // Only two selects are scripted; a third would throw.
    scriptRun({});
    const summary = await mod.runBackfillVenuePhotos();
    assert.equal(summary.coordsRefreshed + summary.coordsDropped + summary.coordsFailed, 0);
    assert.equal(SCRIPT.calls.length, 0);
  });

  describe('coordinate refresh', () => {
    const now = Date.now();
    const aged = (id: string, days: number) => ({
      id,
      name: id,
      googlePlaceId: `place-${id}`,
      googleCoordsAt: new Date(now - days * DAY_MS),
    });

    it('re-fetches by place ID and restamps the coordinates', async () => {
      scriptRun({
        coords: [aged('v1', 26)],
        rest: { location: { 'place-v1': { latitude: 47.6, longitude: -122.3 } } },
      });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.coordsRefreshed, 1);
      assert.equal(SCRIPT.updates.length, 1);
      const { id, vals } = SCRIPT.updates[0];
      assert.equal(id, 'v1');
      assert.equal(vals.latitude, 47.6);
      assert.equal(vals.longitude, -122.3);
      assert.ok(vals.googleCoordsAt instanceof Date);
      assert.ok((vals.googleCoordsAt as Date).getTime() >= now);
    });

    it('keeps coordinates Google would not refresh while they are under 30 days old', async () => {
      scriptRun({ coords: [aged('v1', 26)] });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.coordsFailed, 1);
      assert.equal(summary.coordsDropped, 0);
      assert.equal(SCRIPT.updates.length, 0);
      assert.deepEqual(events('warn'), ['venue.coords.refresh_failed']);
    });

    it('removes coordinates that reach 30 days without a refresh, and queues the venue for a fresh lookup', async () => {
      scriptRun({ coords: [aged('v1', 31)] });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.coordsDropped, 1);
      assert.deepEqual(SCRIPT.updates, [
        {
          id: 'v1',
          vals: { latitude: null, longitude: null, googleCoordsAt: null, placesLookupAt: null },
        },
      ]);
      assert.deepEqual(events('warn'), ['venue.coords.dropped']);
    });

    it('stops at a daily limit, removing only what is past 30 days', async () => {
      scriptRun({
        coords: [aged('v1', 40), aged('v2', 40), aged('v3', 40), aged('v4', 26)],
        rest: {
          location: {
            'place-v1': { latitude: 1, longitude: 2 },
            'place-v2': new DailyLimitError('spend'),
          },
        },
      });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.coordsRefreshed, 1);
      // A refusal is not a failure. v4 is still inside the 30 days, so it waits.
      assert.equal(summary.coordsFailed, 0);
      assert.equal(summary.coordsDropped, 2);
      assert.deepEqual(SCRIPT.calls, ['location:place-v1', 'location:place-v2']);
      assert.deepEqual(
        SCRIPT.updates.map((u) => u.id),
        ['v1', 'v2', 'v3'],
      );
      assert.deepEqual(SCRIPT.updates[2]!.vals, {
        latitude: null,
        longitude: null,
        googleCoordsAt: null,
        placesLookupAt: null,
      });
      assert.deepEqual(events('warn'), [
        'venue.coords.daily_limit',
        'venue.coords.dropped',
        'venue.coords.dropped',
      ]);
    });

    it('counts an unexpected error as a failure and carries on', async () => {
      scriptRun({
        coords: [aged('v1', 26), aged('v2', 26)],
        rest: {
          location: {
            'place-v1': new Error('socket hang up'),
            'place-v2': { latitude: 1, longitude: 2 },
          },
        },
      });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.coordsFailed, 1);
      assert.equal(summary.coordsRefreshed, 1);
      assert.deepEqual(events('error'), ['venue.coords.failed']);
    });

    it('runs before the place-ID pass, so the caching terms come first when the allowance is short', async () => {
      scriptRun({
        coords: [aged('v1', 26)],
        placeIds: [unresolved('v2')],
        rest: { location: { 'place-v1': { latitude: 1, longitude: 2 } } },
      });
      await mod.runBackfillVenuePhotos();
      assert.deepEqual(SCRIPT.calls, ['location:place-v1', 'geocode:v2']);
    });
  });

  describe('place-ID lookup', () => {
    const google = (placeId: string): GeoOutcome => ({
      result: { lat: 47.6, lng: -122.3, source: 'google', googlePlaceId: placeId, photoUrl: 'places/p/photos/x' },
      placesRefused: false,
    });

    it('links a venue and stamps the lookup', async () => {
      scriptRun({ placeIds: [unresolved('v1')], rest: { geocode: { v1: google('place-1') } } });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.placeIdResolved, 1);
      const { id, vals } = SCRIPT.updates[0];
      assert.equal(id, 'v1');
      assert.equal(vals.googlePlaceId, 'place-1');
      assert.equal(vals.latitude, 47.6);
      assert.ok(vals.placesLookupAt instanceof Date);
      assert.ok(vals.googleCoordsAt instanceof Date);
      assert.ok(events('info').includes('venue.placeid.updated'));
    });

    it('stamps a miss too, so the venue is not asked about again for 30 days', async () => {
      scriptRun({ placeIds: [unresolved('v1')] });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.placeIdMissing, 1);
      assert.equal(SCRIPT.updates.length, 1);
      assert.deepEqual(Object.keys(SCRIPT.updates[0].vals), ['placesLookupAt']);
      assert.ok(events('info').includes('venue.placeid.missing'));
    });

    it('stamps a venue with no city without calling Google', async () => {
      scriptRun({ placeIds: [unresolved('v1', { city: null })] });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.placeIdMissing, 1);
      assert.equal(SCRIPT.calls.length, 0);
      assert.deepEqual(Object.keys(SCRIPT.updates[0].vals), ['placesLookupAt']);
    });

    it('when another venue owns the place ID, keeps the rest of the patch (the stamp above all)', async () => {
      scriptRun({
        placeIds: [unresolved('v1')],
        rest: {
          geocode: { v1: google('place-taken') },
          failUpdate: (_id, vals) =>
            vals.googlePlaceId ? Object.assign(new Error('duplicate key'), { code: '23505' }) : undefined,
        },
      });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.placeIdResolved, 0);
      assert.equal(summary.placeIdMissing, 1);
      assert.equal(summary.placeIdFailed, 0);
      assert.equal(SCRIPT.updates.length, 1);
      assert.equal('googlePlaceId' in SCRIPT.updates[0].vals, false);
      assert.ok(SCRIPT.updates[0].vals.placesLookupAt instanceof Date);
      assert.equal(SCRIPT.updates[0].vals.latitude, 47.6);
      assert.deepEqual(events('warn'), ['venue.placeid.conflict']);
    });

    it('stops when Places is refused for budget, keeps free coordinates, and leaves the venue unstamped for tomorrow', async () => {
      scriptRun({
        placeIds: [unresolved('v1'), unresolved('v2')],
        rest: {
          geocode: {
            v1: { result: { lat: 1, lng: 2, source: 'nominatim' }, placesRefused: true },
          },
        },
      });
      const summary = await mod.runBackfillVenuePhotos();
      assert.deepEqual(SCRIPT.calls, ['geocode:v1']);
      assert.equal(summary.placeIdResolved, 0);
      assert.equal(summary.placeIdFailed, 0);
      assert.deepEqual(SCRIPT.updates, [
        { id: 'v1', vals: { latitude: 1, longitude: 2, googleCoordsAt: null } },
      ]);
      assert.deepEqual(events('warn'), ['venue.placeid.daily_limit']);
    });

    it('counts a failed lookup and a failed write, and carries on', async () => {
      scriptRun({
        placeIds: [unresolved('v1'), unresolved('v2'), unresolved('v3')],
        rest: {
          geocode: { v1: new Error('boom'), v2: google('place-2'), v3: google('place-3') },
          failUpdate: (id) => (id === 'v2' ? new Error('connection reset') : undefined),
        },
      });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.placeIdFailed, 2);
      assert.equal(summary.placeIdResolved, 1);
      assert.deepEqual(events('error'), ['venue.placeid.failed', 'venue.placeid.failed']);
    });
  });

  describe('photo refresh (free IDs-only calls)', () => {
    const withPlace = (id: string, photoUrl: string | null, creditFor = photoUrl) => ({
      id,
      name: id,
      googlePlaceId: `place-${id}`,
      photoUrl,
      photoCredit: creditFor && { photo: creditFor, author: 'Bo' },
    });

    const credited = (photo: string) => ({ photoUrl: photo, photoCredit: { photo, author: 'Ana' } });

    it('fills, refreshes, skips unchanged, and reports missing and failed', async () => {
      scriptRun({
        photos: [
          withPlace('new', null),
          withPlace('rotated', 'places/x/photos/old'),
          withPlace('same', 'places/x/photos/same'),
          withPlace('uncredited', 'places/x/photos/c', null),
          withPlace('none', 'places/x/photos/gone'),
          withPlace('err', null),
          { id: 'no-place', name: 'no-place', googlePlaceId: null, photoUrl: null },
        ],
        rest: {
          photoName: {
            'place-new': 'places/x/photos/a',
            'place-rotated': 'places/x/photos/b',
            'place-same': 'places/x/photos/same',
            'place-uncredited': 'places/x/photos/c',
            'place-none': null,
            'place-err': new Error('fetch failed'),
          },
        },
      });
      const summary = await mod.runBackfillVenuePhotos();
      assert.equal(summary.total, 7);
      assert.equal(summary.updated, 1);
      assert.equal(summary.photoRefreshed, 2);
      assert.equal(summary.missing, 1);
      assert.equal(summary.failed, 1);
      assert.deepEqual(SCRIPT.updates, [
        { id: 'new', vals: credited('places/x/photos/a') },
        { id: 'rotated', vals: credited('places/x/photos/b') },
        // Same photo, but its photographer wasn't stored yet.
        { id: 'uncredited', vals: credited('places/x/photos/c') },
      ]);
      // Only the photo-name call: this pass must never make a paid call.
      assert.ok(SCRIPT.calls.every((c) => c.startsWith('photo:')));
      assert.equal(SCRIPT.calls.length, 6);
      assert.deepEqual(events('error'), ['venue.photo.failed']);
    });
  });
});
