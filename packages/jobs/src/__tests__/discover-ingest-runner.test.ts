/**
 * Unit tests for discover-ingest's higher-level runners (ingestVenue,
 * ingestRegion, ingestPerformer, runDiscoverIngest). Mocks the imported
 * `db`, the @showbook/api boundary (matchOrCreate*, searchEvents,
 * inferKind, etc.) so the runners can be exercised without DB or
 * network.
 */

import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

interface Script {
  selectResults: unknown[][];
  insertCount: number;
  updateCount: number;
  deleteResults: unknown[][];
  executeCount: number;
}
const SCRIPT: Script = {
  selectResults: [],
  insertCount: 0,
  updateCount: 0,
  deleteResults: [],
  executeCount: 0,
};
const SEARCHED_LATLONGS: string[] = [];
const STORED: string[] = [];
const SEARCHES: { latlong?: string; onsaleStartDateTime?: string }[] = [];
let freshAnswer: () => void = () => {};
let answer: (params: { latlong?: string; onsaleStartDateTime?: string }) => object[] = () => [];
function reset(opts: Partial<Script> = {}) {
  SCRIPT.selectResults = opts.selectResults ?? [];
  SCRIPT.deleteResults = opts.deleteResults ?? [];
  SCRIPT.insertCount = 0;
  SEARCHED_LATLONGS.length = 0;
  SEARCHES.length = 0;
  STORED.length = 0;
  freshAnswer = () => {};
  answer = () => [];
  SCRIPT.updateCount = 0;
  SCRIPT.executeCount = 0;
}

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

mock.module('@showbook/db', {
  namedExports: {
    db: {
      select: () => mkChain(() => SCRIPT.selectResults.shift() ?? []),
      selectDistinct: () => mkChain(() => SCRIPT.selectResults.shift() ?? []),
      selectDistinctOn: () => mkChain(() => SCRIPT.selectResults.shift() ?? []),
      insert: () => mkChain(() => {
        SCRIPT.insertCount += 1;
        return [];
      }),
      update: () => mkChain(() => {
        SCRIPT.updateCount += 1;
        return [];
      }),
      delete: () => mkChain(() => SCRIPT.deleteResults.shift() ?? []),
      execute: async () => {
        SCRIPT.executeCount += 1;
      },
    },
    announcements: {},
    userVenueFollows: {},
    userPerformerFollows: {},
    userRegions: {},
    venues: {},
    performers: {},
  },
});

mock.module('@showbook/api', {
  namedExports: {
    readTmListing: () => null,
    eventTimeZone: () => 'America/Los_Angeles',
    recordPerformance: async () => ({}),
    recordSales: async () => ({}),
    isTmRateLimited: (err: unknown) => (err as { status?: number } | null)?.status === 429,
    searchEvents: async (params: { latlong?: string; onsaleStartDateTime?: string }) => {
      SEARCHES.push(params);
      if (params.onsaleStartDateTime) freshAnswer();
      if (params.latlong) SEARCHED_LATLONGS.push(params.latlong);
      const events = answer(params);
      return { events, totalElements: events.length, page: 0, size: 200 };
    },
    inferKind: () => 'concert',
    selectBestImage: () => null,
    extractMusicbrainzId: () => null,
    matchOrCreateVenue: async () => ({
      venue: { id: 'v1', name: 'V', city: 'C' },
      created: false,
    }),
    matchOrCreatePerformer: async (input: { name: string }) => (STORED.push(input.name), {
      performer: { id: `perf-${input.name}`, name: input.name },
      created: false,
    }),
  },
});

let mod: typeof import('../discover-ingest');

before(async () => {
  mod = await import('../discover-ingest');
});

beforeEach(() => reset());

describe('ingestVenue', () => {
  it('returns 0 when venue does not exist', async () => {
    reset({ selectResults: [[]] });
    const result = await mod.ingestVenue('00000000-0000-0000-0000-000000000000');
    assert.equal(result.events, 0);
  });

  it('returns 0 when venue has no TM id', async () => {
    reset({ selectResults: [[{ id: 'v1', tmVenueId: null }]] });
    const result = await mod.ingestVenue('v1');
    assert.equal(result.events, 0);
  });

  it('runs end to end for a venue with no TM events', async () => {
    reset({
      selectResults: [
        [{ id: 'v1', tmVenueId: 'tm-v-1' }], // venue lookup
        [], // existingSourceIds
      ],
    });
    const result = await mod.ingestVenue('v1');
    assert.equal(result.events, 0);
  });
});

describe('ingestRegion', () => {
  it('returns 0 when region does not exist', async () => {
    reset({ selectResults: [[]] });
    const result = await mod.ingestRegion('00000000-0000-0000-0000-000000000000');
    assert.equal(result.events, 0);
  });

  it('returns 0 when region is inactive', async () => {
    reset({
      selectResults: [
        [{ id: 'r1', latitude: 40, longitude: -74, radiusMiles: 25, active: false }],
      ],
    });
    const result = await mod.ingestRegion('r1');
    assert.equal(result.events, 0);
  });

  it('runs end to end with empty TM results', async () => {
    reset({
      selectResults: [
        [{ id: 'r1', latitude: 40, longitude: -74, radiusMiles: 25, active: true }],
        [], // followedVenueRows
        [], // existingSourceIds
      ],
    });
    const result = await mod.ingestRegion('r1');
    assert.equal(result.events, 0);
  });
});

describe('regions that still hold an exact position', () => {
  const exact = { id: 'r1', latitude: 37.774929, longitude: -122.419416, radiusMiles: 25, active: true };

  it('ingestRegion sends Ticketmaster the rounded one', async () => {
    reset({ selectResults: [[exact], [], []] });
    await mod.ingestRegion('r1');
    assert.deepEqual([...new Set(SEARCHED_LATLONGS)], ['37.77,-122.42']);
  });

  it('the nightly run does too', async () => {
    reset({ selectResults: [[], [], [exact], []], deleteResults: [[]] });
    await mod.runDiscoverIngest();
    assert.deepEqual([...new Set(SEARCHED_LATLONGS)], ['37.77,-122.42']);
  });
});

describe('shows that were just announced', () => {
  const region = { latitude: 37.77, longitude: -122.42, radiusMiles: 25 };
  const nightly = () => {
    reset({ selectResults: [[], [], [region], []], deleteResults: [[]] });
  };
  const week = 7 * 86_400_000;

  it('are asked for by themselves, before everything else in the region', async () => {
    nightly();
    await mod.runDiscoverIngest();
    const [fresh, all] = SEARCHES;
    assert.match(fresh!.onsaleStartDateTime!, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.ok(Math.abs(Date.parse(fresh!.onsaleStartDateTime!) - (Date.now() - week)) < 60_000);
    assert.equal(all!.onsaleStartDateTime, undefined);
  });

  it("don't take the rest of the region down when that question fails", async () => {
    nightly();
    freshAnswer = () => { throw new Error('400 from Ticketmaster'); };
    await mod.runDiscoverIngest();
    assert.equal(SEARCHES.length, 2);
  });

  const show = (id: string, venueId: string) => ({
    id, name: id, dates: { start: { localDate: '2031-06-05' }, status: { code: 'onsale' } }, classifications: [],
    _embedded: { venues: [{ id: venueId, name: 'Hall', city: { name: 'Oakland' } }], attractions: [{ id: `k-${id}`, name: id }] },
  });

  it('are kept when the usual question fails, and at a venue somebody follows', async () => {
    reset({ selectResults: [[], [{ venueId: 'v1', tmVenueId: 'followed' }], [region], []], deleteResults: [[]] });
    answer = (params) => {
      if (params.onsaleStartDateTime) return [show('Early', 'followed')];
      if (params.latlong) throw new Error('503 from Ticketmaster');
      return [];
    };
    await mod.runDiscoverIngest();
    assert.deepEqual(STORED, ['Early']);
  });
});

describe('ingestPerformer', () => {
  it('returns 0 when performer does not exist', async () => {
    reset({ selectResults: [[]] });
    const result = await mod.ingestPerformer('00000000-0000-0000-0000-000000000000');
    assert.equal(result.events, 0);
  });

  it('returns 0 when performer has no TM id', async () => {
    reset({
      selectResults: [[{ id: 'p1', tmAttractionId: null }]],
    });
    const result = await mod.ingestPerformer('p1');
    assert.equal(result.events, 0);
  });

  it('runs end to end with empty TM results', async () => {
    reset({
      selectResults: [
        [{ id: 'p1', tmAttractionId: 'tm-p-1' }],
        [], // existingSourceIds
      ],
    });
    const result = await mod.ingestPerformer('p1');
    assert.equal(result.events, 0);
  });
});

describe('runDiscoverIngest', () => {
  it('completes phases 1-4 with no follows or regions', async () => {
    reset({
      selectResults: [
        [], // existingSourceIds
        [], // followedVenueRows
        [], // regionRows
        [], // followedPerformerRows
      ],
      deleteResults: [[]], // phase 4 cleanup returns nothing
    });
    const result = await mod.runDiscoverIngest();
    assert.equal(result.phase1Events, 0);
    assert.equal(result.phase2Events, 0);
    assert.equal(result.phase3Events, 0);
    assert.equal(result.pruned, 0);
  });
});
