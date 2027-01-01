import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

interface Script {
  candidates: unknown[];
  searchEventsResults: Array<{ events: unknown[] }>;
  searchAttractionsResults: unknown[][];
  selectBestImageReturns: Array<string | null>;
  updates: Array<{ id: string; coverImageUrl: string }>;
  executeCount: number;
  executeQueries: unknown[];
}

const SCRIPT: Script = {
  candidates: [],
  searchEventsResults: [],
  searchAttractionsResults: [],
  selectBestImageReturns: [],
  updates: [],
  executeCount: 0,
  executeQueries: [],
};

function reset(opts: Partial<Script> = {}) {
  SCRIPT.candidates = opts.candidates ?? [];
  SCRIPT.searchEventsResults = opts.searchEventsResults ?? [];
  SCRIPT.searchAttractionsResults = opts.searchAttractionsResults ?? [];
  SCRIPT.selectBestImageReturns = opts.selectBestImageReturns ?? [];
  SCRIPT.updates = [];
  SCRIPT.executeCount = 0;
  SCRIPT.executeQueries = [];
}

// Walk a drizzle `sql` object's queryChunks tree and collect every bound
// value (the non-StringChunk leaves). Mirrors the helper in
// health-check-checks.test.ts — lets us assert the sibling-propagation
// UPDATE binds each production name as its own scalar param rather than a
// single JS-array param (the prod regression on 2026-06-06: a raw
// `= any(${jsArray})` reached postgres as a stringified array and threw
// "malformed array literal").
function collectBoundValues(chunks: unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const c of chunks) {
    if (c && typeof c === 'object') {
      if ('queryChunks' in c) {
        const nested = (c as { queryChunks: unknown }).queryChunks;
        if (Array.isArray(nested)) out.push(...collectBoundValues(nested));
        continue;
      }
      if ('value' in c && Array.isArray((c as { value: unknown }).value)) {
        // StringChunk: `value` is the literal SQL fragment(s) — skip.
        continue;
      }
      if ('value' in c) out.push((c as { value: unknown }).value);
      continue;
    }
    out.push(c);
  }
  return out;
}

// Minimal drizzle-like fake. The job uses a single chained select(), and
// update().set().where() per row.
const fakeDb = {
  select: () => ({
    from: () => ({
      leftJoin: () => ({
        where: () => Promise.resolve(SCRIPT.candidates),
      }),
    }),
  }),
  update: (_table: unknown) => ({
    set: (vals: { coverImageUrl?: string }) => ({
      where: (predicate: { queryChunks?: unknown[] }) => {
        // Real drizzle-orm `eq(shows.id, row.id)` produces a SQL builder
        // whose queryChunks place the right-hand value at index 3.
        let id = 'unknown';
        if (predicate && Array.isArray(predicate.queryChunks)) {
          const idChunk = predicate.queryChunks[3];
          if (typeof idChunk === 'string') id = idChunk;
        }
        SCRIPT.updates.push({
          id,
          coverImageUrl: vals.coverImageUrl ?? '',
        });
        return Promise.resolve();
      },
    }),
  }),
  execute: async (query: unknown) => {
    SCRIPT.executeCount += 1;
    SCRIPT.executeQueries.push(query);
    return undefined;
  },
};

mock.module('@showbook/db', {
  namedExports: {
    db: fakeDb,
    shows: { id: 'shows.id' },
    venues: { id: 'venues.id' },
  },
});

mock.module('@showbook/api', {
  namedExports: {
    paidWork: async () => null,
    isTmRateLimited: (err: unknown) => (err as { status?: number } | null)?.status === 429,
    searchEvents: async () =>
      SCRIPT.searchEventsResults.shift() ?? { events: [] },
    searchAttractions: async () => SCRIPT.searchAttractionsResults.shift() ?? [],
    selectBestImage: () =>
      SCRIPT.selectBestImageReturns.length > 0
        ? SCRIPT.selectBestImageReturns.shift() ?? null
        : null,
    // Mirror the real helper: walk exact-name matches first, then
    // `<name> (...)` variants, and return the first with usable images.
    // The mock pulls per-candidate image URLs from `selectBestImageReturns`
    // so individual tests can script "first candidate has no images, but
    // the second one does" — that's the failure mode the
    // pickAttractionImage helper exists to handle.
    pickAttractionImage: (
      candidates: Array<{ name: string; images?: unknown[] }>,
      productionName: string,
    ) => {
      const target = productionName.trim().toLowerCase();
      const tryReturn = (): string | null => {
        return SCRIPT.selectBestImageReturns.length > 0
          ? SCRIPT.selectBestImageReturns.shift() ?? null
          : null;
      };
      for (const c of candidates) {
        if (c.name.trim().toLowerCase() !== target) continue;
        const url = tryReturn();
        if (url) return url;
      }
      const suffixPrefix = `${target} (`;
      for (const c of candidates) {
        const n = c.name.trim().toLowerCase();
        if (!n.startsWith(suffixPrefix) || !n.endsWith(')')) continue;
        const url = tryReturn();
        if (url) return url;
      }
      return null;
    },
  },
});

mock.module('@showbook/observability', {
  namedExports: {
    child: () => ({
      info: () => {},
      warn: () => {},
      error: () => {},
      child() {
        return this;
      },
    }),
    flushObservability: async () => {},
  },
});

let mod: typeof import('../backfill-show-cover-images');

before(async () => {
  mod = await import('../backfill-show-cover-images');
});

describe('runBackfillShowCoverImages', () => {
  beforeEach(() => {
    reset();
  });

  it('returns zeros when no candidate rows', async () => {
    reset({ candidates: [] });
    const result = await mod.runBackfillShowCoverImages();
    assert.deepEqual(result, { total: 0, updated: 0, missing: 0, failed: 0 });
    assert.equal(SCRIPT.updates.length, 0);
  });

  it('uses TM event search image when venue+date are present', async () => {
    reset({
      candidates: [
        {
          id: 'show-1',
          productionName: 'Oh, Mary!',
          date: '2026-06-01',
          endDate: null,
          tmVenueId: 'tm-venue-1',
        },
      ],
      searchEventsResults: [{ events: [{ images: [{ url: 'https://tm/img.jpg' }] }] }],
      selectBestImageReturns: ['https://tm/img.jpg'],
    });
    const result = await mod.runBackfillShowCoverImages();
    assert.equal(result.updated, 1);
    assert.equal(result.missing, 0);
    assert.equal(SCRIPT.updates.length, 1);
    assert.equal(SCRIPT.updates[0].id, 'show-1');
    assert.equal(SCRIPT.updates[0].coverImageUrl, 'https://tm/img.jpg');
  });

  it('falls back to attraction search when no event match', async () => {
    reset({
      candidates: [
        {
          id: 'show-2',
          productionName: 'Ragtime',
          date: '2026-06-03',
          endDate: null,
          tmVenueId: null, // forces straight to attraction path
        },
      ],
      searchAttractionsResults: [
        [{ name: 'Ragtime', images: [{ url: 'https://tm/ragtime.jpg' }] }],
      ],
      selectBestImageReturns: ['https://tm/ragtime.jpg'],
    });
    const result = await mod.runBackfillShowCoverImages();
    assert.equal(result.updated, 1);
    assert.equal(SCRIPT.updates[0].coverImageUrl, 'https://tm/ragtime.jpg');
  });

  it('counts missing when neither path returns an image', async () => {
    reset({
      candidates: [
        {
          id: 'show-3',
          productionName: 'Obscure Off-Broadway',
          date: '2026-07-01',
          endDate: null,
          tmVenueId: null,
        },
      ],
      searchAttractionsResults: [[]],
    });
    const result = await mod.runBackfillShowCoverImages();
    assert.equal(result.updated, 0);
    assert.equal(result.missing, 1);
    assert.equal(SCRIPT.updates.length, 0);
  });

  it('skips attraction matches whose name does not match', async () => {
    reset({
      candidates: [
        {
          id: 'show-4',
          productionName: 'Hamlet',
          date: '2026-08-01',
          endDate: null,
          tmVenueId: null,
        },
      ],
      // TM returns "Hamilton" — wrong show, must not be used.
      searchAttractionsResults: [
        [{ name: 'Hamilton', images: [{ url: 'https://tm/wrong.jpg' }] }],
      ],
    });
    const result = await mod.runBackfillShowCoverImages();
    assert.equal(result.updated, 0);
    assert.equal(result.missing, 1);
  });

  it('falls through to a `<name> (...)` variant when the exact-name match has no usable images', async () => {
    // Real prod regression (2026-05-21): "Cabaret at the Kit Kat Club" is a
    // stale TM record with no art alongside a maintained
    // "Cabaret at the Kit Kat Club (NY)" record carrying the real poster.
    // selectBestImageReturns scripts the helper: first call (exact-name
    // candidate) returns null, second call (suffix-variant candidate)
    // returns the URL.
    reset({
      candidates: [
        {
          id: 'show-cabaret',
          productionName: 'Cabaret at the Kit Kat Club',
          date: '2024-06-20',
          endDate: null,
          tmVenueId: null,
        },
      ],
      searchAttractionsResults: [
        [
          { name: 'Cabaret at the Kit Kat Club', images: [] },
          { name: 'Cabaret at the Kit Kat Club (NY)', images: [{ url: 'https://tm/ny.jpg' }] },
        ],
      ],
      selectBestImageReturns: [null, 'https://tm/ny.jpg'],
    });
    const result = await mod.runBackfillShowCoverImages();
    assert.equal(result.updated, 1);
    assert.equal(SCRIPT.updates[0].coverImageUrl, 'https://tm/ny.jpg');
  });

  it('caches lookups by productionName across rows', async () => {
    reset({
      candidates: [
        { id: 'show-a', productionName: 'Wicked', date: null, endDate: null, tmVenueId: null },
        { id: 'show-b', productionName: 'wicked', date: null, endDate: null, tmVenueId: null },
      ],
      // Only one attraction result — second row should hit the cache.
      searchAttractionsResults: [
        [{ name: 'Wicked', images: [{ url: 'https://tm/wicked.jpg' }] }],
      ],
      selectBestImageReturns: ['https://tm/wicked.jpg'],
    });
    const result = await mod.runBackfillShowCoverImages();
    assert.equal(result.updated, 2);
    assert.equal(SCRIPT.updates.length, 2);
    assert.equal(SCRIPT.updates[0].coverImageUrl, 'https://tm/wicked.jpg');
    assert.equal(SCRIPT.updates[1].coverImageUrl, 'https://tm/wicked.jpg');
  });

  it('binds the sibling-propagation names as scalar params, not a JS array', async () => {
    // Regression for the 2026-06-06 prod failure: a single found cover made
    // `filledNames` a one-element array, and the old `= any(${filledNames})`
    // reached postgres as a stringified array literal ("malformed array
    // literal: \"death of a salesman\"", SQLSTATE 22P02), failing the whole
    // pg-boss job. The fix builds an explicit `ARRAY[$1, $2, …]` so each name
    // binds as its own text param.
    reset({
      candidates: [
        {
          id: 'show-salesman',
          productionName: 'Death of a Salesman',
          date: null,
          endDate: null,
          tmVenueId: null,
        },
      ],
      searchAttractionsResults: [
        [{ name: 'Death of a Salesman', images: [{ url: 'https://tm/dos.jpg' }] }],
      ],
      selectBestImageReturns: ['https://tm/dos.jpg'],
    });
    const result = await mod.runBackfillShowCoverImages();
    assert.equal(result.updated, 1);
    // The propagation UPDATE must have run (filledNames non-empty).
    assert.equal(SCRIPT.executeCount, 1);
    const query = SCRIPT.executeQueries[0] as { queryChunks?: unknown[] };
    assert.ok(
      Array.isArray(query.queryChunks),
      'execute should receive a drizzle sql object',
    );
    const bound = collectBoundValues(query.queryChunks);
    // No bound value may itself be an array — that's the broken
    // `any(${jsArray})` shape that postgres rejects.
    const arrayParams = bound.filter((v) => Array.isArray(v));
    assert.equal(
      arrayParams.length,
      0,
      `no bind param should be a JS array, got ${JSON.stringify(arrayParams)}`,
    );
    // The production name must be bound as an individual scalar param.
    assert.ok(
      bound.includes('death of a salesman'),
      'expected the lowercased production name as a scalar bind param',
    );
  });
});
