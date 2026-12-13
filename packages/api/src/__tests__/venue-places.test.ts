/**
 * When a venue may be looked up in Google Places and what a lookup writes
 * (`venue-places.ts`), plus `runAsUserId` (`cost-actor-db.ts`). The geocoder
 * and the database are stubbed; the rules are the thing under test.
 */

import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

import * as realDb from '@showbook/db';

type Outcome = { result: Record<string, unknown> | null; placesRefused: boolean };
const SCRIPT: {
  outcome: Outcome;
  geocodeCalls: Array<[string, string, string | null]>;
  selectResults: unknown[][];
  updates: Array<Record<string, unknown>>;
  updateThrows: unknown[];
} = {
  outcome: { result: null, placesRefused: false },
  geocodeCalls: [],
  selectResults: [],
  updates: [],
  updateThrows: [],
};

function chain(result: () => unknown) {
  const proxy: object = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
            try {
              return Promise.resolve(result()).then(resolve, reject);
            } catch (err) {
              return Promise.reject(err).then(resolve, reject);
            }
          };
        }
        return () => proxy;
      },
    },
  );
  return proxy;
}

const fakeDb = {
  select: () => chain(() => SCRIPT.selectResults.shift() ?? []),
  update: () => ({
    set: (patch: Record<string, unknown>) =>
      chain(() => {
        const boom = SCRIPT.updateThrows.shift();
        if (boom) throw boom;
        SCRIPT.updates.push(patch);
        return [];
      }),
  }),
};

mock.module('@showbook/db', { namedExports: { ...realDb, db: fakeDb } });
mock.module('../geocode.js', {
  namedExports: {
    geocodeVenueDetailed: async (name: string, city: string, state: string | null) => {
      SCRIPT.geocodeCalls.push([name, city, state]);
      return SCRIPT.outcome;
    },
  },
});

let vp: typeof import('../venue-places');
let actorDb: typeof import('../cost-actor-db');
let actor: typeof import('../cost-actor');

before(async () => {
  vp = await import('../venue-places');
  actorDb = await import('../cost-actor-db');
  actor = await import('../cost-actor');
});

beforeEach(() => {
  SCRIPT.outcome = { result: null, placesRefused: false };
  SCRIPT.geocodeCalls = [];
  SCRIPT.selectResults = [];
  SCRIPT.updates = [];
  SCRIPT.updateThrows = [];
});

const NOW = new Date('2026-12-12T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

const bare = {
  id: 'v1',
  name: 'The Hall',
  city: 'Town',
  stateRegion: null as string | null,
  googlePlaceId: null as string | null,
  photoUrl: null as string | null,
  latitude: null as number | null,
  longitude: null as number | null,
  placesLookupAt: null as Date | null,
};

describe('needsPlacesLookup', () => {
  it('never for a venue that already has a place ID and coordinates', () => {
    const venue = { ...bare, googlePlaceId: 'gp', latitude: 1, longitude: 2 };
    assert.equal(vp.needsPlacesLookup(venue, NOW), false);
    // Even if the last lookup was long ago: nothing is missing.
    assert.equal(vp.needsPlacesLookup({ ...venue, placesLookupAt: daysAgo(400) }, NOW), false);
  });

  it('yes for a venue Places has never been asked about', () => {
    assert.equal(vp.needsPlacesLookup(bare, NOW), true);
    assert.equal(vp.needsPlacesLookup({ ...bare, latitude: 1, longitude: 2 }, NOW), true);
    assert.equal(vp.needsPlacesLookup({ ...bare, googlePlaceId: 'gp' }, NOW), true);
  });

  it('not again within 30 days of the last attempt, hit or miss', () => {
    assert.equal(vp.needsPlacesLookup({ ...bare, placesLookupAt: daysAgo(1) }, NOW), false);
    assert.equal(vp.needsPlacesLookup({ ...bare, placesLookupAt: daysAgo(29.9) }, NOW), false);
    assert.equal(vp.needsPlacesLookup({ ...bare, placesLookupAt: daysAgo(30) }, NOW), true);
  });

  it('the coordinate refresh age sits inside the 30-day cache limit', () => {
    assert.ok(vp.GOOGLE_COORDS_MAX_AGE_MS < 30 * 24 * 60 * 60 * 1000);
    assert.equal(vp.PLACES_LOOKUP_TTL_MS, 30 * 24 * 60 * 60 * 1000);
  });
});

describe('venuePatchFromGeocode', () => {
  const google = {
    name: 'The Hall',
    lat: 10,
    lng: 20,
    stateRegion: 'CA',
    country: 'US',
    googlePlaceId: 'gp-1',
    photoUrl: 'places/gp-1/photos/a',
    source: 'google' as const,
  };

  it('a Google answer fills what is missing and dates the coordinates', () => {
    const patch = vp.venuePatchFromGeocode(bare, { result: google, placesRefused: false }, NOW);
    assert.deepEqual(patch, {
      placesLookupAt: NOW,
      googlePlaceId: 'gp-1',
      photoUrl: 'places/gp-1/photos/a',
      latitude: 10,
      longitude: 20,
      googleCoordsAt: NOW,
      stateRegion: 'CA',
    });
  });

  it('never overwrites a value the venue already has', () => {
    const existing = {
      ...bare,
      googlePlaceId: 'kept',
      photoUrl: 'kept-photo',
      latitude: 1,
      longitude: 2,
      stateRegion: 'NY',
    };
    assert.deepEqual(
      vp.venuePatchFromGeocode(existing, { result: google, placesRefused: false }, NOW),
      { placesLookupAt: NOW },
    );
  });

  it('Nominatim coordinates are not dated as Google coordinates', () => {
    const patch = vp.venuePatchFromGeocode(
      bare,
      { result: { lat: 5, lng: 6, source: 'nominatim' } as never, placesRefused: false },
      NOW,
    );
    assert.deepEqual(patch, { placesLookupAt: NOW, latitude: 5, longitude: 6, googleCoordsAt: null });
  });

  it('a miss still records that Places was asked', () => {
    assert.deepEqual(vp.venuePatchFromGeocode(bare, { result: null, placesRefused: false }, NOW), {
      placesLookupAt: NOW,
    });
  });

  it('a lookup skipped for budget is not recorded, so it is retried tomorrow', () => {
    assert.deepEqual(vp.venuePatchFromGeocode(bare, { result: null, placesRefused: true }, NOW), {});
    // Nominatim may still have answered; keep its coordinates.
    assert.deepEqual(
      vp.venuePatchFromGeocode(
        bare,
        { result: { lat: 5, lng: 6, source: 'nominatim' } as never, placesRefused: true },
        NOW,
      ),
      { latitude: 5, longitude: 6, googleCoordsAt: null },
    );
  });
});

describe('backfillVenuePlace', () => {
  it('does not call Places for a venue that has a place ID and coordinates', async () => {
    SCRIPT.selectResults = [[{ ...bare, googlePlaceId: 'gp', latitude: 1, longitude: 2 }]];
    await vp.backfillVenuePlace(fakeDb as never, 'v1');
    assert.deepEqual(SCRIPT.geocodeCalls, []);
    assert.deepEqual(SCRIPT.updates, []);
  });

  it('does not call Places for a venue asked about in the last 30 days', async () => {
    SCRIPT.selectResults = [[{ ...bare, placesLookupAt: new Date() }]];
    await vp.backfillVenuePlace(fakeDb as never, 'v1');
    assert.deepEqual(SCRIPT.geocodeCalls, []);
  });

  it('skips a venue that is gone or has nothing to search on', async () => {
    SCRIPT.selectResults = [[]];
    await vp.backfillVenuePlace(fakeDb as never, 'missing');
    SCRIPT.selectResults = [[{ ...bare, city: '' }]];
    await vp.backfillVenuePlace(fakeDb as never, 'v1');
    assert.deepEqual(SCRIPT.geocodeCalls, []);
  });

  it('looks the venue up once and writes the answer', async () => {
    SCRIPT.selectResults = [[{ ...bare, stateRegion: 'CA' }]];
    SCRIPT.outcome = {
      result: { lat: 10, lng: 20, googlePlaceId: 'gp-1', source: 'google' },
      placesRefused: false,
    };
    await vp.backfillVenuePlace(fakeDb as never, 'v1');
    assert.deepEqual(SCRIPT.geocodeCalls, [['The Hall', 'Town', 'CA']]);
    assert.equal(SCRIPT.updates.length, 1);
    assert.equal(SCRIPT.updates[0]!.googlePlaceId, 'gp-1');
    assert.ok(SCRIPT.updates[0]!.placesLookupAt instanceof Date);
  });

  it('writes nothing when the lookup was skipped for budget and nothing came back', async () => {
    SCRIPT.selectResults = [[bare]];
    SCRIPT.outcome = { result: null, placesRefused: true };
    await vp.backfillVenuePlace(fakeDb as never, 'v1');
    assert.equal(SCRIPT.geocodeCalls.length, 1);
    assert.deepEqual(SCRIPT.updates, []);
  });

  it('when another venue owns the place ID, keeps the rest so the lookup is not repeated', async () => {
    SCRIPT.selectResults = [[bare]];
    SCRIPT.outcome = {
      result: { lat: 10, lng: 20, googlePlaceId: 'taken', source: 'google' },
      placesRefused: false,
    };
    SCRIPT.updateThrows = [{ cause: { code: '23505' } }];
    await vp.backfillVenuePlace(fakeDb as never, 'v1');
    assert.equal(SCRIPT.updates.length, 1);
    assert.equal('googlePlaceId' in SCRIPT.updates[0]!, false);
    assert.equal(SCRIPT.updates[0]!.latitude, 10);
    assert.ok(SCRIPT.updates[0]!.placesLookupAt instanceof Date);
  });

  it('rethrows any other database error', async () => {
    SCRIPT.selectResults = [[bare]];
    SCRIPT.outcome = { result: { lat: 1, lng: 2, source: 'nominatim' }, placesRefused: false };
    SCRIPT.updateThrows = [new Error('connection lost')];
    await assert.rejects(() => vp.backfillVenuePlace(fakeDb as never, 'v1'), /connection lost/);
  });
});

describe('runAsUserId', () => {
  it('runs as the user, exempt only when their stored email is on the list', async () => {
    const saved = process.env.SHOWBOOK_COST_EXEMPT_EMAILS;
    process.env.SHOWBOOK_COST_EXEMPT_EMAILS = 'owner@example.com';
    try {
      SCRIPT.selectResults = [[{ id: 'u1', email: 'someone@example.com' }]];
      assert.deepEqual(await actorDb.runAsUserId('u1', async () => actor.currentCostActor()), {
        kind: 'user',
        userId: 'u1',
        exempt: false,
      });
      SCRIPT.selectResults = [[{ id: 'u2', email: 'OWNER@example.com' }]];
      assert.deepEqual(await actorDb.runAsUserId('u2', async () => actor.currentCostActor()), {
        kind: 'user',
        userId: 'u2',
        exempt: true,
      });
    } finally {
      if (saved === undefined) delete process.env.SHOWBOOK_COST_EXEMPT_EMAILS;
      else process.env.SHOWBOOK_COST_EXEMPT_EMAILS = saved;
    }
  });

  it('refuses a user id with no row: a request path does not spend for a missing account', async () => {
    SCRIPT.selectResults = [[]];
    let ran = false;
    await assert.rejects(
      () =>
        actorDb.runAsUserId('deleted', async () => {
          ran = true;
        }),
      (err) => err instanceof actorDb.UnknownCostActorError,
    );
    assert.equal(ran, false);
  });

  it('a queued job whose user was deleted opts in to the system allowance', async () => {
    SCRIPT.selectResults = [[]];
    assert.deepEqual(
      await actorDb.runAsUserId('deleted', async () => actor.currentCostActor(), {
        onMissing: 'system',
      }),
      { kind: 'system' },
    );
  });
});
