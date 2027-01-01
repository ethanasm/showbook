/**
 * Unit tests for job-queue.ts. Covers the success and failure branches of
 * each enqueue helper plus isRegionIngestPending without touching pg-boss
 * or Postgres. The pg-boss singleton is pre-populated on globalThis so
 * getSender() returns a fake; the db.execute used by isRegionIngestPending
 * is monkey-patched per test.
 *
 * Run with:
 *   pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/job-queue.test.ts
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// Provide a DATABASE_URL so the @showbook/db client can be imported without
// blowing up. We never make real queries — db.execute is patched per test.
process.env.DATABASE_URL ??= 'postgresql://x:x@127.0.0.1:1/x';

type FakeJob = { id: string; state: string };

type FakeBoss = {
  send: (queue: string, payload: unknown, options?: unknown) => Promise<string | null>;
  findJobs: (queue: string, options: { key?: string }) => Promise<FakeJob[]>;
  deleteJob: (queue: string, ids: string[]) => Promise<void>;
  start: () => Promise<void>;
};

type Globals = {
  __showbookSender?: FakeBoss;
  __showbookSenderStarting?: Promise<FakeBoss>;
};

const globals = globalThis as unknown as Globals;

// Capture sends so we can assert on them.
let lastSent: { queue: string; payload: unknown; options?: unknown } | null = null;
let nextSendResult: string | null = 'job-id-1';
let shouldThrow: Error | null = null;
let storedJobs: FakeJob[] = [];
let lastFind: { queue: string; key?: string } | null = null;
let deleted: { queue: string; ids: string[] }[] = [];

function installFakeBoss() {
  lastSent = null;
  nextSendResult = 'job-id-1';
  shouldThrow = null;
  storedJobs = [];
  lastFind = null;
  deleted = [];
  globals.__showbookSender = {
    async send(queue: string, payload: unknown, options?: unknown) {
      if (shouldThrow) throw shouldThrow;
      lastSent = { queue, payload, options };
      return nextSendResult;
    },
    async findJobs(queue: string, options: { key?: string }) {
      if (shouldThrow) throw shouldThrow;
      lastFind = { queue, key: options.key };
      return storedJobs;
    },
    async deleteJob(queue: string, ids: string[]) {
      deleted.push({ queue, ids });
    },
    async start() {},
  };
  delete globals.__showbookSenderStarting;
}

function clearFakeBoss() {
  delete globals.__showbookSender;
  delete globals.__showbookSenderStarting;
}

// Import after the fake is installable. We import dynamically inside the
// tests so the module picks up our pre-populated globalThis.__showbookSender.
// (Static imports here would also work because getSender is called per
// invocation and reads globalThis at that point, but doing it in the test
// keeps the dependency on the module ordering explicit.)
let mod: typeof import('../job-queue');
let db: typeof import('@showbook/db').db;
beforeEach(async () => {
  installFakeBoss();
  if (!mod) mod = await import('../job-queue');
  if (!db) ({ db } = await import('@showbook/db'));
});

afterEach(() => {
  clearFakeBoss();
});

// ── enqueueIngestVenue ────────────────────────────────────────────────

test('enqueueIngestVenue: sends job with venueId payload', async () => {
  await mod.enqueueIngestVenue('venue-42');
  assert.equal(lastSent?.queue, mod.JOB_NAMES.INGEST_VENUE);
  assert.deepEqual(lastSent?.payload, { venueId: 'venue-42' });
});

test('enqueueIngestVenue: swallows errors and resolves', async () => {
  shouldThrow = new Error('queue down');
  // Should not reject — the helper logs and returns void.
  await mod.enqueueIngestVenue('venue-err');
  assert.equal(lastSent, null);
});

// ── enqueueIngestPerformer ────────────────────────────────────────────

test('enqueueIngestPerformer: sends job with performerId payload', async () => {
  await mod.enqueueIngestPerformer('perf-7');
  assert.equal(lastSent?.queue, mod.JOB_NAMES.INGEST_PERFORMER);
  assert.deepEqual(lastSent?.payload, { performerId: 'perf-7' });
});

test('enqueueIngestPerformer: swallows errors and resolves', async () => {
  shouldThrow = new Error('boss broken');
  await mod.enqueueIngestPerformer('perf-x');
  assert.equal(lastSent, null);
});

// ── enqueueIngestRegion ───────────────────────────────────────────────

test('enqueueIngestRegion: returns job id from boss.send on success', async () => {
  nextSendResult = 'abc-123';
  const id = await mod.enqueueIngestRegion('region-1');
  assert.equal(id, 'abc-123');
  assert.equal(lastSent?.queue, mod.JOB_NAMES.INGEST_REGION);
  assert.deepEqual(lastSent?.payload, { regionId: 'region-1' });
});

test('enqueueIngestRegion: passes through null result', async () => {
  nextSendResult = null;
  const id = await mod.enqueueIngestRegion('region-2');
  assert.equal(id, null);
});

test('enqueueIngestRegion: returns null on send failure', async () => {
  shouldThrow = new Error('nope');
  const id = await mod.enqueueIngestRegion('region-3');
  assert.equal(id, null);
});

// ── who triggered it + per-target dedupe ─────────────────────────────

test('ingest enqueues carry the triggering userId in the job payload', async () => {
  await mod.enqueueIngestVenue('venue-1', { userId: 'user-a' });
  assert.deepEqual(lastSent?.payload, { venueId: 'venue-1', userId: 'user-a' });

  await mod.enqueueIngestPerformer('perf-1', { userId: 'user-b' });
  assert.deepEqual(lastSent?.payload, { performerId: 'perf-1', userId: 'user-b' });

  await mod.enqueueIngestRegion('region-1', { userId: 'user-c' });
  assert.deepEqual(lastSent?.payload, { regionId: 'region-1', userId: 'user-c' });
});

test('ingest enqueues with no trigger carry no userId (the job runs as system)', async () => {
  await mod.enqueueIngestVenue('venue-1');
  assert.deepEqual(lastSent?.payload, { venueId: 'venue-1' });
  await mod.enqueueIngestPerformer('perf-1', {});
  assert.deepEqual(lastSent?.payload, { performerId: 'perf-1' });
});

test('ingest enqueues are deduped per target for one UTC day', async () => {
  // singletonKey + singletonSeconds is what pg-boss turns into the unique
  // (name, singleton_on, singleton_key) slot. 86,400s makes the slot the UTC
  // day. Dropping either option silently turns the dedupe off.
  assert.equal(mod.INGEST_DEDUPE_SECONDS, 86_400);

  await mod.enqueueIngestVenue('venue-1', { userId: 'user-a' });
  assert.deepEqual(lastSent?.options, { singletonKey: 'venue:venue-1', singletonSeconds: 86_400 });

  await mod.enqueueIngestPerformer('perf-1');
  assert.deepEqual(lastSent?.options, { singletonKey: 'performer:perf-1', singletonSeconds: 86_400 });

  await mod.enqueueIngestRegion('region-1');
  assert.deepEqual(lastSent?.options, { singletonKey: 'region:region-1', singletonSeconds: 86_400 });
});

test('the dedupe key is the target, not the user: two users share one slot', async () => {
  await mod.enqueueIngestVenue('venue-1', { userId: 'user-a' });
  const first = lastSent?.options;
  await mod.enqueueIngestVenue('venue-1', { userId: 'user-b' });
  assert.deepEqual(lastSent?.options, first);
});

test('a deduped enqueue (boss.send resolves null) returns null without throwing', async () => {
  nextSendResult = null;
  assert.equal(await mod.enqueueIngestVenue('venue-1', { userId: 'user-a' }), null);
  assert.equal(await mod.enqueueIngestPerformer('perf-1', { userId: 'user-a' }), null);
  assert.equal(await mod.enqueueIngestRegion('region-1', { userId: 'user-a' }), null);
});

test('enqueueIngestVenue / Performer return the job id when a job was queued', async () => {
  nextSendResult = 'job-9';
  assert.equal(await mod.enqueueIngestVenue('venue-1'), 'job-9');
  assert.equal(await mod.enqueueIngestPerformer('perf-1'), 'job-9');
});

// ── releaseIngestDedupe ───────────────────────────────────────────────

test('releaseIngestDedupe: deletes only the finished jobs holding the target slot', async () => {
  storedJobs = [
    { id: 'done-today', state: 'completed' },
    { id: 'done-yesterday', state: 'completed' },
    { id: 'running', state: 'active' },
    { id: 'queued', state: 'created' },
    { id: 'broke', state: 'failed' },
  ];
  await mod.releaseIngestDedupe('venue', 'venue-1');
  assert.deepEqual(lastFind, { queue: mod.JOB_NAMES.INGEST_VENUE, key: 'venue:venue-1' });
  assert.deepEqual(deleted, [
    { queue: mod.JOB_NAMES.INGEST_VENUE, ids: ['done-today', 'done-yesterday'] },
  ]);
});

test('releaseIngestDedupe: looks in the performer queue for a performer', async () => {
  storedJobs = [{ id: 'p-done', state: 'completed' }];
  await mod.releaseIngestDedupe('performer', 'perf-1');
  assert.deepEqual(lastFind, { queue: mod.JOB_NAMES.INGEST_PERFORMER, key: 'performer:perf-1' });
  assert.deepEqual(deleted, [{ queue: mod.JOB_NAMES.INGEST_PERFORMER, ids: ['p-done'] }]);
});

test('releaseIngestDedupe: deletes nothing when no job has finished', async () => {
  storedJobs = [{ id: 'running', state: 'active' }];
  await mod.releaseIngestDedupe('venue', 'venue-1');
  assert.deepEqual(deleted, []);
});

test('releaseIngestDedupe: swallows queue errors (the unfollow must not fail)', async () => {
  shouldThrow = new Error('queue down');
  await mod.releaseIngestDedupe('venue', 'venue-1');
  assert.deepEqual(deleted, []);
});

// ── enqueueSetlistRetry ───────────────────────────────────────────────

test('enqueueSetlistRetry: sends job with empty payload, returns job id', async () => {
  nextSendResult = 'setlist-job-1';
  const id = await mod.enqueueSetlistRetry();
  assert.equal(id, 'setlist-job-1');
  assert.equal(lastSent?.queue, mod.JOB_NAMES.SETLIST_RETRY);
  assert.deepEqual(lastSent?.payload, {});
});

test('enqueueSetlistRetry: returns null on send failure', async () => {
  shouldThrow = new Error('queue is down');
  const id = await mod.enqueueSetlistRetry();
  assert.equal(id, null);
  assert.equal(lastSent, null);
});

// ── isRegionIngestPending ─────────────────────────────────────────────

test('isRegionIngestPending: true when execute returns rows', async () => {
  const original = db.execute;
  (db as unknown as { execute: unknown }).execute = async () =>
    [{ '?column?': 1 }] as unknown as ReturnType<typeof db.execute>;
  try {
    const pending = await mod.isRegionIngestPending('region-a');
    assert.equal(pending, true);
  } finally {
    (db as unknown as { execute: unknown }).execute = original;
  }
});

test('isRegionIngestPending: false when execute returns no rows', async () => {
  const original = db.execute;
  (db as unknown as { execute: unknown }).execute = async () =>
    [] as unknown as ReturnType<typeof db.execute>;
  try {
    const pending = await mod.isRegionIngestPending('region-b');
    assert.equal(pending, false);
  } finally {
    (db as unknown as { execute: unknown }).execute = original;
  }
});

test('isRegionIngestPending: false on db error (logs and short-circuits)', async () => {
  const original = db.execute;
  (db as unknown as { execute: unknown }).execute = async () => {
    throw new Error('pgboss schema missing');
  };
  try {
    const pending = await mod.isRegionIngestPending('region-c');
    assert.equal(pending, false);
  } finally {
    (db as unknown as { execute: unknown }).execute = original;
  }
});

// ── getPendingIngests ─────────────────────────────────────────────────

test('getPendingIngests: returns empty when no candidates are passed', async () => {
  const original = db.execute;
  let called = false;
  (db as unknown as { execute: unknown }).execute = async () => {
    called = true;
    return [] as unknown as ReturnType<typeof db.execute>;
  };
  try {
    const pending = await mod.getPendingIngests({
      venueIds: [],
      performerIds: [],
      regionIds: [],
    });
    assert.deepEqual(pending, { venueIds: [], performerIds: [], regionIds: [] });
    assert.equal(called, false, 'must not query when there are no candidates');
  } finally {
    (db as unknown as { execute: unknown }).execute = original;
  }
});

test('getPendingIngests: filters pgboss rows down to candidate IDs', async () => {
  const original = db.execute;
  (db as unknown as { execute: unknown }).execute = async () =>
    [
      { name: mod.JOB_NAMES.INGEST_VENUE, venue_id: 'v-1', performer_id: null, region_id: null },
      { name: mod.JOB_NAMES.INGEST_VENUE, venue_id: 'v-other', performer_id: null, region_id: null },
      { name: mod.JOB_NAMES.INGEST_PERFORMER, venue_id: null, performer_id: 'p-1', region_id: null },
      { name: mod.JOB_NAMES.INGEST_REGION, venue_id: null, performer_id: null, region_id: 'r-1' },
      { name: mod.JOB_NAMES.INGEST_REGION, venue_id: null, performer_id: null, region_id: 'r-skip' },
    ] as unknown as ReturnType<typeof db.execute>;
  try {
    const pending = await mod.getPendingIngests({
      venueIds: ['v-1', 'v-2'],
      performerIds: ['p-1'],
      regionIds: ['r-1'],
    });
    assert.deepEqual(pending.venueIds, ['v-1']);
    assert.deepEqual(pending.performerIds, ['p-1']);
    assert.deepEqual(pending.regionIds, ['r-1']);
  } finally {
    (db as unknown as { execute: unknown }).execute = original;
  }
});

test('getPendingIngests: deduplicates repeated rows for the same target', async () => {
  const original = db.execute;
  (db as unknown as { execute: unknown }).execute = async () =>
    [
      { name: mod.JOB_NAMES.INGEST_VENUE, venue_id: 'v-1', performer_id: null, region_id: null },
      { name: mod.JOB_NAMES.INGEST_VENUE, venue_id: 'v-1', performer_id: null, region_id: null },
    ] as unknown as ReturnType<typeof db.execute>;
  try {
    const pending = await mod.getPendingIngests({
      venueIds: ['v-1'],
      performerIds: [],
      regionIds: [],
    });
    assert.deepEqual(pending.venueIds, ['v-1']);
  } finally {
    (db as unknown as { execute: unknown }).execute = original;
  }
});

test('getPendingIngests: returns empty on db error (logs and short-circuits)', async () => {
  const original = db.execute;
  (db as unknown as { execute: unknown }).execute = async () => {
    throw new Error('pgboss schema missing');
  };
  try {
    const pending = await mod.getPendingIngests({
      venueIds: ['v-1'],
      performerIds: [],
      regionIds: [],
    });
    assert.deepEqual(pending, { venueIds: [], performerIds: [], regionIds: [] });
  } finally {
    (db as unknown as { execute: unknown }).execute = original;
  }
});

// ── performersWithRecentCorpusFill ────────────────────────────────────

test('performersWithRecentCorpusFill: returns empty without querying when no candidates', async () => {
  const original = db.execute;
  let called = false;
  (db as unknown as { execute: unknown }).execute = async () => {
    called = true;
    return [] as unknown as ReturnType<typeof db.execute>;
  };
  try {
    const recent = await mod.performersWithRecentCorpusFill([]);
    assert.equal(recent.size, 0);
    assert.equal(called, false, 'must not query when there are no candidates');
  } finally {
    (db as unknown as { execute: unknown }).execute = original;
  }
});

test('performersWithRecentCorpusFill: returns the candidate subset with a recent job', async () => {
  const original = db.execute;
  (db as unknown as { execute: unknown }).execute = async () =>
    [
      { performer_id: 'p-1' },
      { performer_id: 'p-other' },
      { performer_id: null },
    ] as unknown as ReturnType<typeof db.execute>;
  try {
    const recent = await mod.performersWithRecentCorpusFill(['p-1', 'p-2']);
    // p-1 has a recent job; p-2 doesn't; p-other isn't a candidate.
    assert.deepEqual([...recent], ['p-1']);
  } finally {
    (db as unknown as { execute: unknown }).execute = original;
  }
});

test('performersWithRecentCorpusFill: returns empty on db error (fails open)', async () => {
  const original = db.execute;
  (db as unknown as { execute: unknown }).execute = async () => {
    throw new Error('pgboss schema missing');
  };
  try {
    const recent = await mod.performersWithRecentCorpusFill(['p-1']);
    assert.equal(recent.size, 0);
  } finally {
    (db as unknown as { execute: unknown }).execute = original;
  }
});

// ── getSender caching path (covers the IIFE's "starting" branch) ──────

test('getSender: reuses the in-flight starting promise when called twice', async () => {
  // Force the starting branch by clearing both the cached instance and any
  // prior starting promise, then setting a starting promise that resolves
  // to a fake. Both enqueue calls should resolve through the same promise.
  delete globals.__showbookSender;
  let resolveStart: (b: FakeBoss) => void = () => {};
  const started = new Promise<FakeBoss>((res) => {
    resolveStart = res;
  });
  globals.__showbookSenderStarting = started;

  const calls: Array<{ queue: string; payload: unknown }> = [];
  const fake: FakeBoss = {
    async send(queue, payload) {
      calls.push({ queue, payload });
      return 'ok';
    },
    async findJobs() {
      return [];
    },
    async deleteJob() {},
    async start() {},
  };

  // Kick off two enqueues that will await the starting promise.
  const p1 = mod.enqueueIngestVenue('v-1');
  const p2 = mod.enqueueIngestPerformer('p-1');
  // Resolve the starting promise after both calls are awaiting.
  resolveStart(fake);
  await Promise.all([p1, p2]);

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], { queue: mod.JOB_NAMES.INGEST_VENUE, payload: { venueId: 'v-1' } });
  assert.deepEqual(calls[1], { queue: mod.JOB_NAMES.INGEST_PERFORMER, payload: { performerId: 'p-1' } });
});

test('a client that could not start is tried again by the next call', async () => {
  clearFakeBoss();
  const url = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://x:x@127.0.0.1:1/x';
  try {
    await mod.enqueueIngestVenue('v');
    assert.equal(globals.__showbookSenderStarting, undefined);
  } finally {
    process.env.DATABASE_URL = url;
  }
});
