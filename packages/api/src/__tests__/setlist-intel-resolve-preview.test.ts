/**
 * Unit tests for `setlistIntelRouter.resolveTrackPreview`, the row-play
 * resolver. Clips come from iTunes for every user; Spotify is never
 * involved, connected or not.
 *
 * `mock.module` swaps the iTunes client, so the procedure runs end to end
 * against the fake DB with no network. Each test uses a fresh userId so the
 * per-user rate-limit buckets stay isolated.
 */

import { before, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';

let itunesResult: { previewUrl: string; storeUrl: string; durationMs: number | null } | null = null;
let itunesThrows: Error | null = null;
let itunesCalls = 0;
let tokenReads = 0;

mock.module('../spotify-tokens.js', {
  namedExports: {
    ensureFreshUserToken: async () => {
      tokenReads += 1;
      return null;
    },
  },
});

class ITunesErrorMock extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = 'ITunesError';
  }
}

mock.module('../itunes.js', {
  namedExports: {
    ITunesError: ITunesErrorMock,
    searchTrackPreview: async () => {
      itunesCalls += 1;
      if (itunesThrows) throw itunesThrows;
      return itunesResult && { artist: 'a', title: 't', ...itunesResult };
    },
  },
});

let setlistIntelRouter: typeof import('../routers/setlist-intel').setlistIntelRouter;
let makeFakeDb: typeof import('./_fake-db').makeFakeDb;
let fakeCtx: typeof import('./_fake-db').fakeCtx;
let fakeUuid: typeof import('./_test-helpers').fakeUuid;
let resetBudget: typeof import('../budget')._resetBudgetCountersForTests;

before(async () => {
  ({ setlistIntelRouter } = await import('../routers/setlist-intel'));
  ({ makeFakeDb, fakeCtx } = await import('./_fake-db'));
  ({ fakeUuid } = await import('./_test-helpers'));
  ({ _resetBudgetCountersForTests: resetBudget } = await import('../budget'));
});

// The iTunes limits count per clock minute, so a real clock that turns over
// part-way through a test would hand out a second allowance.
const NOW = Date.now();
beforeEach(async () => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  itunesResult = null;
  itunesThrows = null;
  itunesCalls = 0;
  tokenReads = 0;
  await resetBudget();
});

interface CachedRow {
  id: string;
  previewUrl: string | null;
  storeUrl: string | null;
  previewCheckedAt: Date | null;
}

type Write = { op: 'insert' | 'update'; row: Record<string, unknown> };

/** A caller plus the rows the procedure writes to `songs`. */
function makeCaller(userId: string, cached: CachedRow | null = null) {
  const headlinerId = fakeUuid('p', 'h');
  const db = makeFakeDb({ selectResults: [cached ? [cached] : []] });
  const writes: Write[] = [];
  Object.assign(db, {
    update: () => ({
      set: (row: Record<string, unknown>) => {
        writes.push({ op: 'update', row });
        return { where: async () => [] };
      },
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        writes.push({ op: 'insert', row });
        return { onConflictDoNothing: async () => [] };
      },
    }),
  });
  Object.assign(db.query, {
    shows: {
      findFirst: async () => ({
        id: 'show',
        userId,
        setlists: null,
        setlist: ['Tragic Kingdom'],
        showPerformers: [
          {
            role: 'headliner',
            sortOrder: 0,
            performer: { id: headlinerId, name: 'No Doubt' },
          },
        ],
      }),
    },
  });
  const caller = setlistIntelRouter.createCaller(fakeCtx(db, userId) as never);
  return {
    writes,
    resolve: (title = 'Tragic Kingdom') =>
      caller.resolveTrackPreview({ showId: fakeUuid('s', '1'), title }),
  };
}

const CLIP = 'https://audio-ssl.itunes.apple.com/clip.m4a';
const STORE = 'https://music.apple.com/us/album/x/1?i=2&app=itunes';

describe('resolveTrackPreview', () => {
  test('stores and returns the iTunes clip without reading a Spotify token', async () => {
    itunesResult = { previewUrl: CLIP, storeUrl: STORE, durationMs: 331_667 };
    const { resolve, writes } = makeCaller('preview-hit');
    assert.deepEqual(await resolve(), {
      previewUrl: CLIP,
      storeUrl: STORE,
      spotifyTrackId: null,
    });
    assert.equal(tokenReads, 0);
    assert.equal(writes.length, 1);
    assert.equal(writes[0]!.op, 'insert');
    assert.equal(writes[0]!.row.previewUrl, CLIP);
    assert.equal(writes[0]!.row.previewStoreUrl, STORE);
    assert.equal(writes[0]!.row.durationMs, 331_667);
    assert.ok(writes[0]!.row.previewCheckedAt instanceof Date);
    assert.equal('spotifyTrackId' in writes[0]!.row, false);
  });

  test('updates an existing row that was never looked up', async () => {
    itunesResult = { previewUrl: CLIP, storeUrl: STORE, durationMs: null };
    const { resolve, writes } = makeCaller('preview-update', {
      id: 'song-1',
      previewUrl: null,
      storeUrl: null,
      previewCheckedAt: null,
    });
    assert.equal((await resolve()).previewUrl, CLIP);
    assert.equal(writes[0]!.op, 'update');
    assert.equal('durationMs' in writes[0]!.row, false, 'keeps a known duration');
  });

  test('remembers that iTunes has no clip', async () => {
    const { resolve, writes } = makeCaller('preview-none');
    assert.equal((await resolve()).previewUrl, null);
    assert.equal(writes[0]!.row.previewUrl, null);
    assert.ok(writes[0]!.row.previewCheckedAt instanceof Date);
  });

  test('answers a title outside the setlist but does not store it', async () => {
    itunesResult = { previewUrl: CLIP, storeUrl: STORE, durationMs: null };
    const { resolve, writes } = makeCaller('preview-foreign');
    assert.equal((await resolve('Spam')).previewUrl, CLIP);
    assert.equal(writes.length, 0);
  });

  test('asks again once a miss is over 30 days old', async () => {
    itunesResult = { previewUrl: CLIP, storeUrl: STORE, durationMs: null };
    const { resolve } = makeCaller('preview-old-miss', {
      id: 'song-1',
      previewUrl: null,
      storeUrl: null,
      previewCheckedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
    });
    assert.equal((await resolve()).previewUrl, CLIP);
  });

  // Clips stored before store links were kept.
  const linkless = { id: 'song-1', previewUrl: CLIP, storeUrl: null };

  test('looks a clip without a store link up again, however recent, and stores the link', async () => {
    itunesResult = { previewUrl: CLIP, storeUrl: STORE, durationMs: null };
    const { resolve, writes } = makeCaller('preview-linkless', {
      ...linkless,
      previewCheckedAt: new Date(),
    });
    assert.equal((await resolve()).storeUrl, STORE);
    assert.equal(writes[0]!.op, 'update');
    assert.equal(writes[0]!.row.previewStoreUrl, STORE);
  });

  test('never serves a clip whose store link could not be found', async () => {
    itunesThrows = new ITunesErrorMock('iTunes unreachable', 0);
    const { resolve, writes } = makeCaller('preview-linkless-fail', {
      ...linkless,
      previewCheckedAt: new Date(),
    });
    assert.deepEqual(await resolve(), { previewUrl: null, storeUrl: null, spotifyTrackId: null });
    assert.equal(writes.length, 0);
  });

  test('one user may start 10 iTunes lookups a minute', async () => {
    for (let i = 0; i < 10; i += 1) await makeCaller('preview-user').resolve(`Song ${i}`);
    await assert.rejects(() => makeCaller('preview-user').resolve('One more'), /./);
    assert.equal(itunesCalls, 10);
  });

  for (const [name, previewUrl, storeUrl] of [
    ['a clip', CLIP, STORE],
    ['a known miss', null, null],
  ] as const) {
    test(`serves ${name} from the row without calling iTunes`, async () => {
      const { resolve, writes } = makeCaller(`preview-cached-${name}`, {
        id: 'song-1',
        previewUrl,
        storeUrl,
        previewCheckedAt: new Date(),
      });
      assert.deepEqual(await resolve(), { previewUrl, storeUrl, spotifyTrackId: null });
      assert.equal(itunesCalls, 0);
      assert.equal(writes.length, 0);
    });
  }

  for (const [name, error] of [
    ['Apple rate-limits us', new ITunesErrorMock('iTunes rate limited', 403)],
    ['iTunes is unreachable', new ITunesErrorMock('iTunes unreachable', 0)],
    ['the lookup throws something else', new Error('boom')],
  ] as const) {
    test(`stores nothing when ${name}, so a later tap retries`, async () => {
      itunesThrows = error;
      const { resolve, writes } = makeCaller(`preview-fail-${name}`);
      assert.equal((await resolve()).previewUrl, null);
      assert.equal(writes.length, 0);
    });
  }

  test('the deployment-wide limit (20/min) skips the 21st iTunes call and stores nothing', async () => {
    itunesResult = { previewUrl: CLIP, storeUrl: STORE, durationMs: null };
    for (let i = 0; i < 20; i += 1) {
      await makeCaller(`preview-limit-${i % 2}`).resolve(`Song ${i}`);
    }
    const { resolve, writes } = makeCaller('preview-limit-2');
    assert.equal((await resolve('One too many')).previewUrl, null);
    assert.equal(itunesCalls, 20);
    assert.equal(writes.length, 0);
  });
});
