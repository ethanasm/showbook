/**
 * Two properties of the follow / unfollow / region / import mutations that
 * the per-user cost cap depends on:
 *
 * 1. Every ingest job a user causes is enqueued with that user's id, so the
 *    job handler can run it as that user (their Ticketmaster share, their
 *    paid-lookup meter) instead of as the system.
 * 2. Follow and unfollow are rate limited per user.
 *
 * The job queue is mocked so the enqueue arguments can be read back.
 */

import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';

type Enqueue = { kind: 'venue' | 'performer' | 'region'; id: string; trigger: unknown };
const enqueued: Enqueue[] = [];
const released: { target: string; id: string }[] = [];

mock.module('../job-queue.js', {
  namedExports: {
    enqueueIngestVenue: async (id: string, trigger?: unknown) => {
      enqueued.push({ kind: 'venue', id, trigger });
      return 'job-venue';
    },
    enqueueIngestPerformer: async (id: string, trigger?: unknown) => {
      enqueued.push({ kind: 'performer', id, trigger });
      return 'job-performer';
    },
    enqueueIngestRegion: async (id: string, trigger?: unknown) => {
      enqueued.push({ kind: 'region', id, trigger });
      return 'job-region';
    },
    releaseIngestDedupe: async (target: string, id: string) => {
      released.push({ target, id });
    },
    isRegionIngestPending: async () => false,
    getPendingIngests: async () => ({ venueIds: [], performerIds: [], regionIds: [] }),
  },
});

mock.module('../performer-matcher.js', {
  namedExports: {
    matchOrCreatePerformer: async (input: { name: string }) => ({
      performer: { id: `perf-${input.name}`, name: input.name },
      created: false,
    }),
  },
});

// venues.follow backfills the venue's Place ID after the enqueue. Not under
// test here, and it would spend the scripted selects.
mock.module('../venue-places.js', {
  namedExports: {
    backfillVenuePlace: async () => null,
  },
});

let performersRouter: typeof import('../routers/performers').performersRouter;
let venuesRouter: typeof import('../routers/venues').venuesRouter;
let preferencesRouter: typeof import('../routers/preferences').preferencesRouter;
let importSelectedArtists: typeof import('../import-shared').importSelectedArtists;
let FOLLOW_RATE_LIMIT: typeof import('../follow-rate-limits').FOLLOW_RATE_LIMIT;
let UNFOLLOW_RATE_LIMIT: typeof import('../follow-rate-limits').UNFOLLOW_RATE_LIMIT;
let makeFakeDb: typeof import('./_fake-db').makeFakeDb;
let fakeCtx: typeof import('./_fake-db').fakeCtx;

before(async () => {
  ({ performersRouter } = await import('../routers/performers'));
  ({ venuesRouter } = await import('../routers/venues'));
  ({ preferencesRouter } = await import('../routers/preferences'));
  ({ importSelectedArtists } = await import('../import-shared'));
  ({ FOLLOW_RATE_LIMIT, UNFOLLOW_RATE_LIMIT } = await import('../follow-rate-limits'));
  ({ makeFakeDb, fakeCtx } = await import('./_fake-db'));
});

beforeEach(() => {
  enqueued.length = 0;
  released.length = 0;
});

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const PERFORMER_ID = '22222222-2222-4222-8222-222222222222';
const REGION_ID = '33333333-3333-4333-8333-333333333333';

// The rate-limit buckets are process-wide and keyed by user id, so every
// test acts as its own user.
let userSeq = 0;
function freshUser(): string {
  userSeq += 1;
  return `trigger-user-${userSeq}`;
}

function ctxFor(userId: string, selectResults: unknown[] = [], extra: object = {}) {
  const db = makeFakeDb({ authUserId: userId, selectResults, ...extra });
  return fakeCtx(db, userId) as never;
}

function isTooMany(err: unknown): boolean {
  return err instanceof TRPCError && err.code === 'TOO_MANY_REQUESTS';
}

describe('user-triggered ingests carry the triggering user', () => {
  it('venues.follow', async () => {
    const userId = freshUser();
    await venuesRouter.createCaller(ctxFor(userId, [[]])).follow({ venueId: VENUE_ID });
    assert.deepEqual(enqueued, [{ kind: 'venue', id: VENUE_ID, trigger: { userId } }]);
  });

  it('performers.follow', async () => {
    const userId = freshUser();
    await performersRouter
      .createCaller(ctxFor(userId, [[]]))
      .follow({ performerId: PERFORMER_ID });
    assert.deepEqual(enqueued, [{ kind: 'performer', id: PERFORMER_ID, trigger: { userId } }]);
  });

  it('performers.followAttraction', async () => {
    const userId = freshUser();
    await performersRouter
      .createCaller(ctxFor(userId, [[]]))
      .followAttraction({ tmAttractionId: 'tm-1', name: 'Phoebe' });
    assert.deepEqual(enqueued, [{ kind: 'performer', id: 'perf-Phoebe', trigger: { userId } }]);
  });

  it('preferences.addRegion', async () => {
    const userId = freshUser();
    const region = {
      id: REGION_ID,
      userId,
      cityName: 'NYC',
      latitude: 40.7,
      longitude: -74,
      radiusMiles: 25,
      active: true,
    };
    await preferencesRouter
      .createCaller(ctxFor(userId, [[]], { insertResults: [[region]] }))
      .addRegion({ cityName: 'NYC', latitude: 40.7, longitude: -74, radiusMiles: 25 });
    assert.deepEqual(enqueued, [{ kind: 'region', id: REGION_ID, trigger: { userId } }]);
  });

  it('preferences.toggleRegion, on re-activation', async () => {
    const userId = freshUser();
    const existing = {
      id: REGION_ID,
      userId,
      cityName: 'LA',
      latitude: 34,
      longitude: -118,
      radiusMiles: 25,
      active: false,
    };
    await preferencesRouter
      .createCaller(
        ctxFor(userId, [[existing]], { updateResults: [[{ ...existing, active: true }]] }),
      )
      .toggleRegion({ regionId: REGION_ID });
    assert.deepEqual(enqueued, [{ kind: 'region', id: REGION_ID, trigger: { userId } }]);
  });

  it('the bulk artist import (Spotify), once per artist', async () => {
    const userId = freshUser();
    const db = makeFakeDb({ authUserId: null });
    const { imported } = await importSelectedArtists(
      db as never,
      userId,
      [
        { tmAttractionId: 'tm-1', name: 'A' },
        { tmAttractionId: 'tm-2', name: 'B' },
      ],
      'spotify',
    );
    assert.equal(imported.length, 2);
    assert.deepEqual(enqueued, [
      { kind: 'performer', id: 'perf-A', trigger: { userId } },
      { kind: 'performer', id: 'perf-B', trigger: { userId } },
    ]);
  });
});

describe('follow / unfollow rate limits', () => {
  it('venues.follow trips after 30 a minute, per user', async () => {
    assert.deepEqual(FOLLOW_RATE_LIMIT, { max: 30, windowMs: 60_000 });
    const userId = freshUser();
    for (let i = 0; i < FOLLOW_RATE_LIMIT.max; i++) {
      await venuesRouter.createCaller(ctxFor(userId, [[]])).follow({ venueId: VENUE_ID });
    }
    await assert.rejects(
      () => venuesRouter.createCaller(ctxFor(userId, [[]])).follow({ venueId: VENUE_ID }),
      isTooMany,
    );
    // The refused call queued nothing.
    assert.equal(enqueued.length, FOLLOW_RATE_LIMIT.max);

    // Someone else is unaffected.
    const other = freshUser();
    await venuesRouter.createCaller(ctxFor(other, [[]])).follow({ venueId: VENUE_ID });
    assert.equal(enqueued.length, FOLLOW_RATE_LIMIT.max + 1);
  });

  it('performers.follow and followAttraction share one bucket', async () => {
    const userId = freshUser();
    for (let i = 0; i < FOLLOW_RATE_LIMIT.max; i++) {
      const caller = performersRouter.createCaller(ctxFor(userId, [[]]));
      if (i % 2 === 0) await caller.follow({ performerId: PERFORMER_ID });
      else await caller.followAttraction({ tmAttractionId: 'tm-1', name: 'Phoebe' });
    }
    await assert.rejects(
      () =>
        performersRouter
          .createCaller(ctxFor(userId, [[]]))
          .follow({ performerId: PERFORMER_ID }),
      isTooMany,
    );
    await assert.rejects(
      () =>
        performersRouter
          .createCaller(ctxFor(userId, [[]]))
          .followAttraction({ tmAttractionId: 'tm-1', name: 'Phoebe' }),
      isTooMany,
    );
    assert.equal(enqueued.length, FOLLOW_RATE_LIMIT.max);
  });

  it('a user out of venue follows can still follow artists and unfollow venues', async () => {
    const userId = freshUser();
    for (let i = 0; i < FOLLOW_RATE_LIMIT.max; i++) {
      await venuesRouter.createCaller(ctxFor(userId, [[]])).follow({ venueId: VENUE_ID });
    }
    await assert.rejects(
      () => venuesRouter.createCaller(ctxFor(userId, [[]])).follow({ venueId: VENUE_ID }),
      isTooMany,
    );
    await performersRouter
      .createCaller(ctxFor(userId, [[]]))
      .follow({ performerId: PERFORMER_ID });
    await venuesRouter
      .createCaller(ctxFor(userId, [[{ userId: 'someone-else' }], [{ id: VENUE_ID }]]))
      .unfollow({ venueId: VENUE_ID });
  });

  it('venues.unfollow trips after 60 a minute', async () => {
    assert.deepEqual(UNFOLLOW_RATE_LIMIT, { max: 60, windowMs: 60_000 });
    const userId = freshUser();
    const stillFollowed = () => [[{ userId: 'someone-else' }], [{ id: VENUE_ID }]];
    for (let i = 0; i < UNFOLLOW_RATE_LIMIT.max; i++) {
      await venuesRouter
        .createCaller(ctxFor(userId, stillFollowed()))
        .unfollow({ venueId: VENUE_ID });
    }
    await assert.rejects(
      () =>
        venuesRouter
          .createCaller(ctxFor(userId, stillFollowed()))
          .unfollow({ venueId: VENUE_ID }),
      isTooMany,
    );
  });

  it('performers.unfollow trips after 60 a minute', async () => {
    const userId = freshUser();
    for (let i = 0; i < UNFOLLOW_RATE_LIMIT.max; i++) {
      await performersRouter
        .createCaller(ctxFor(userId, [[{ userId: 'someone-else' }]]))
        .unfollow({ performerId: PERFORMER_ID });
    }
    await assert.rejects(
      () =>
        performersRouter
          .createCaller(ctxFor(userId, [[{ userId: 'someone-else' }]]))
          .unfollow({ performerId: PERFORMER_ID }),
      isTooMany,
    );
  });
});

describe('unfollow releases the ingest dedupe slot with the last follower', () => {
  it('venue: released when nobody follows it any more', async () => {
    const userId = freshUser();
    await venuesRouter
      .createCaller(ctxFor(userId, [[], [], [{ id: VENUE_ID }]]))
      .unfollow({ venueId: VENUE_ID });
    assert.deepEqual(released, [{ target: 'venue', id: VENUE_ID }]);
  });

  it('venue: kept while someone else follows it', async () => {
    const userId = freshUser();
    await venuesRouter
      .createCaller(ctxFor(userId, [[{ userId: 'someone-else' }], [{ id: VENUE_ID }]]))
      .unfollow({ venueId: VENUE_ID });
    assert.deepEqual(released, []);
  });

  it('performer: released when nobody follows them any more', async () => {
    const userId = freshUser();
    await performersRouter
      .createCaller(ctxFor(userId, [[], []]))
      .unfollow({ performerId: PERFORMER_ID });
    assert.deepEqual(released, [{ target: 'performer', id: PERFORMER_ID }]);
  });

  it('performer: kept while someone else follows them', async () => {
    const userId = freshUser();
    await performersRouter
      .createCaller(ctxFor(userId, [[{ userId: 'someone-else' }]]))
      .unfollow({ performerId: PERFORMER_ID });
    assert.deepEqual(released, []);
  });
});
