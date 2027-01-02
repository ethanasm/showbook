/**
 * The targeted ingests (ingestVenue / ingestPerformer / ingestRegion) are the
 * pg-boss jobs a user triggers by following something, adding a region, or
 * pressing refresh. They run as that user, so the Ticketmaster client can
 * refuse them: the user's daily share is used up (TmDailyShareError), or the
 * key itself is rate limited (a 429 that spent its retries).
 *
 * Either way the job has to end cleanly. A throw would send it into the
 * queue's three retries, each of which spends more calls against a limit that
 * has not lifted.
 */

import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

const SELECTS: unknown[][] = [];
let selectsConsumed = 0;

function mkChain(getResult: () => unknown) {
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      if (prop === 'then') {
        const value = getResult();
        return (resolve: (v: unknown) => unknown) => Promise.resolve(value).then(resolve);
      }
      return () => proxy;
    },
  };
  const proxy: object = new Proxy({}, handler);
  return proxy;
}

const nextSelect = () => {
  selectsConsumed += 1;
  return SELECTS.shift() ?? [];
};

mock.module('@showbook/db', {
  namedExports: {
    db: {
      select: () => mkChain(nextSelect),
      selectDistinct: () => mkChain(nextSelect),
      selectDistinctOn: () => mkChain(nextSelect),
      insert: () => mkChain(() => []),
      update: () => mkChain(() => []),
      delete: () => mkChain(() => []),
      execute: async () => {},
    },
    announcements: {},
    showAnnouncementLinks: {},
    userVenueFollows: {},
    userPerformerFollows: {},
    userRegions: {},
    venues: {},
    performers: {},
  },
});

class FakeTmError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
class FakeTmDailyShareError extends FakeTmError {
  constructor() {
    super('Ticketmaster daily share used up', 429);
  }
}

let searchEventsImpl: () => Promise<unknown>;
let searchCalls = 0;

mock.module('@showbook/api', {
  namedExports: {
    readTmListing: () => null,
    recordPerformance: async () => ({}),
    recordSales: async () => ({}),
    isTmRateLimited: (err: unknown) => err instanceof FakeTmError && err.status === 429,
    TmDailyShareError: FakeTmDailyShareError,
    searchEvents: async () => {
      searchCalls += 1;
      return searchEventsImpl();
    },
    inferKind: () => 'concert',
    selectBestImage: () => null,
    extractMusicbrainzId: () => null,
    extractFestivalName: (name: string) => name,
    isPrimaryEventUrl: () => true,
    eventTimeZone: () => 'America/Los_Angeles',
    matchOrCreateVenue: async () => ({ venue: { id: 'v1' }, created: false }),
    matchOrCreatePerformer: async (input: { name: string }) => ({
      performer: { id: `perf-${input.name}`, name: input.name },
      created: false,
    }),
  },
});

type LogLine = { level: 'info' | 'warn' | 'error'; fields: Record<string, unknown> };
const logs: LogLine[] = [];
const record = (level: LogLine['level']) => (fields: Record<string, unknown>) => {
  logs.push({ level, fields });
};

mock.module('@showbook/observability', {
  namedExports: {
    child: () => ({
      info: record('info'),
      warn: record('warn'),
      error: record('error'),
      debug: () => {},
      child() {
        return this;
      },
    }),
    flushObservability: async () => {},
  },
});

let mod: typeof import('../discover-ingest');

before(async () => {
  mod = await import('../discover-ingest');
});

beforeEach(() => {
  SELECTS.length = 0;
  selectsConsumed = 0;
  searchCalls = 0;
  logs.length = 0;
  searchEventsImpl = async () => ({ events: [], totalElements: 0, page: 0, size: 200 });
});

const rateLimitLogs = () =>
  logs.filter((l) => l.fields.event === 'discover.ingest.targeted.rate_limited');

const venueRow = [{ id: 'v1', tmVenueId: 'tm-v-1' }];
const performerRow = [{ id: 'p1', tmAttractionId: 'tm-p-1' }];
const regionRow = [{ id: 'r1', latitude: 40, longitude: -74, radiusMiles: 25, active: true }];

describe('targeted ingest: the triggering user is out of Ticketmaster share', () => {
  beforeEach(() => {
    searchEventsImpl = async () => {
      throw new FakeTmDailyShareError();
    };
  });

  it('ingestVenue ends cleanly, ingests nothing, and says so once at info', async () => {
    SELECTS.push(venueRow);
    const result = await mod.ingestVenue('v1');
    assert.deepEqual(result, { events: 0, rateLimited: true });
    assert.equal(searchCalls, 1);
    assert.deepEqual(rateLimitLogs(), [
      {
        level: 'info',
        fields: {
          event: 'discover.ingest.targeted.rate_limited',
          reason: 'daily_share',
          venueId: 'v1',
        },
      },
    ]);
    // Stopped at the fetch: only the venue lookup ran, not the scan of every
    // stored Ticketmaster id, and nothing logged a completed ingest.
    assert.equal(selectsConsumed, 1);
    assert.equal(
      logs.some((l) => l.fields.event === 'discover.ingest.targeted.venue'),
      false,
    );
  });

  it('ingestPerformer ends cleanly', async () => {
    SELECTS.push(performerRow);
    const result = await mod.ingestPerformer('p1');
    assert.deepEqual(result, { events: 0, rateLimited: true });
    assert.deepEqual(
      rateLimitLogs().map((l) => [l.level, l.fields.reason, l.fields.performerId]),
      [['info', 'daily_share', 'p1']],
    );
    assert.equal(selectsConsumed, 1);
  });

  it('ingestRegion ends cleanly', async () => {
    SELECTS.push(regionRow);
    const result = await mod.ingestRegion('r1');
    assert.deepEqual(result, { events: 0, rateLimited: true });
    assert.deepEqual(
      rateLimitLogs().map((l) => [l.level, l.fields.reason, l.fields.regionId]),
      [['info', 'daily_share', 'r1']],
    );
    assert.equal(selectsConsumed, 1);
  });
});

describe('targeted ingest: the Ticketmaster key itself is rate limited', () => {
  beforeEach(() => {
    searchEventsImpl = async () => {
      throw new FakeTmError('Ticketmaster API error: 429', 429);
    };
  });

  it('ends cleanly with one warn instead of throwing into pg-boss retries', async () => {
    SELECTS.push(venueRow);
    assert.deepEqual(await mod.ingestVenue('v1'), { events: 0, rateLimited: true });
    SELECTS.push(performerRow);
    assert.deepEqual(await mod.ingestPerformer('p1'), { events: 0, rateLimited: true });
    SELECTS.push(regionRow);
    assert.deepEqual(await mod.ingestRegion('r1'), { events: 0, rateLimited: true });
    assert.deepEqual(
      rateLimitLogs().map((l) => [l.level, l.fields.reason]),
      [
        ['warn', 'tm_429'],
        ['warn', 'tm_429'],
        ['warn', 'tm_429'],
      ],
    );
  });

  it('a limit hit on a later page also ends cleanly', async () => {
    let page = 0;
    searchEventsImpl = async () => {
      page += 1;
      if (page > 1) throw new FakeTmError('Ticketmaster API error: 429', 429);
      return {
        events: Array.from({ length: 200 }, (_, i) => ({ id: `e${i}` })),
        totalElements: 900,
        page: 0,
        size: 200,
      };
    };
    SELECTS.push(venueRow);
    assert.deepEqual(await mod.ingestVenue('v1'), { events: 0, rateLimited: true });
    assert.equal(searchCalls, 2);
  });
});

describe('targeted ingest: other failures still throw', () => {
  it('a Ticketmaster 500 propagates, so pg-boss retries it', async () => {
    searchEventsImpl = async () => {
      throw new FakeTmError('Ticketmaster API error: 500', 500);
    };
    SELECTS.push(venueRow);
    await assert.rejects(() => mod.ingestVenue('v1'), /500/);
    SELECTS.push(performerRow);
    await assert.rejects(() => mod.ingestPerformer('p1'), /500/);
    SELECTS.push(regionRow);
    await assert.rejects(() => mod.ingestRegion('r1'), /500/);
    assert.deepEqual(rateLimitLogs(), []);
  });

  it('a normal run reports no rate limit', async () => {
    SELECTS.push(venueRow, []);
    assert.deepEqual(await mod.ingestVenue('v1'), { events: 0 });
    assert.deepEqual(rateLimitLogs(), []);
  });
});
