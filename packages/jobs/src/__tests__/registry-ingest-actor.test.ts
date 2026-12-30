/**
 * The user-triggered ingest queues run as the user who triggered them.
 *
 * The enqueue side puts `userId` on the job. The handler has to run the
 * ingest inside that user's cost actor, because the Ticketmaster client and
 * the paid-lookup meter decide whom to charge by reading the actor at the
 * moment of the call. With no actor the job counts as the system, and the
 * queue becomes a way around the per-user Ticketmaster share.
 *
 * The real handlers are captured from `registerAllJobs` and driven with fake
 * jobs. The ingest functions are stubbed to record `currentCostActor()`,
 * which is what the Ticketmaster client would see.
 */

import { describe, it, before, beforeEach, after, mock } from 'node:test';
import assert from 'node:assert/strict';

// Keep this test offline. Several job modules the registry imports pull in
// `load-env-local`, which walks up from the CWD to the nearest `.env.local`
// and fills in any key not already set. From a checkout that has one, that
// hands this process real Langfuse keys, and running a handler (`runJob` ->
// `withTrace`) would then post a trace over the network. A key that is set,
// even to the empty string, is left alone by the loader, and the empty
// string reads as "not configured" everywhere it is consumed.
process.env.DATABASE_URL ??= 'postgresql://x:x@127.0.0.1:1/x';
process.env.LANGFUSE_PUBLIC_KEY = '';
process.env.LANGFUSE_SECRET_KEY = '';
process.env.AXIOM_TOKEN = '';

type Actor = { kind: 'user'; userId: string; exempt: boolean } | { kind: 'system' };

let currentCostActor: () => Actor;
const seen: { fn: string; id: string; actor: Actor }[] = [];
let ingestResult: { events: number; rateLimited?: true } = { events: 3 };
let ingestError: Error | null = null;

function stub(fn: string) {
  return async (id: string) => {
    seen.push({ fn, id, actor: currentCostActor() });
    if (ingestError) throw ingestError;
    return ingestResult;
  };
}

mock.module('../discover-ingest.js', {
  namedExports: {
    runDiscoverIngest: async () => ({ phase1Events: 0, phase2Events: 0, phase3Events: 0, pruned: 0 }),
    ingestVenue: stub('ingestVenue'),
    ingestPerformer: stub('ingestPerformer'),
    ingestRegion: stub('ingestRegion'),
  },
});

type Handler = (jobs: { id: string; name: string; data: unknown }[]) => Promise<void>;
const handlers = new Map<string, Handler>();

// The user lookup `runAsUserId` makes. Each entry is one SELECT's rows.
let userLookups: unknown[][] = [];
let userLookupCount = 0;
let restoreSelect: () => void = () => {};

let JOBS: typeof import('../registry').JOBS;
const prevExempt = process.env.SHOWBOOK_COST_EXEMPT_EMAILS;

before(async () => {
  const api = await import('@showbook/api');
  currentCostActor = api.currentCostActor as () => Actor;

  const { db } = await import('@showbook/db');
  const original = db.select;
  (db as unknown as { select: unknown }).select = () => {
    const rows = userLookups.shift() ?? [];
    userLookupCount += 1;
    const chain: Record<string, unknown> = {
      from: () => chain,
      where: () => chain,
      limit: () => Promise.resolve(rows),
    };
    return chain;
  };
  restoreSelect = () => {
    (db as unknown as { select: unknown }).select = original;
  };

  const registry = await import('../registry');
  JOBS = registry.JOBS;
  await registry.registerAllJobs({
    createQueue: async () => {},
    updateQueue: async () => {},
    schedule: async () => {},
    unschedule: async () => {},
    work: async (name: string, handler: Handler) => {
      handlers.set(name, handler);
      return 'worker-id';
    },
  } as never);
});

after(() => {
  restoreSelect();
  if (prevExempt === undefined) delete process.env.SHOWBOOK_COST_EXEMPT_EMAILS;
  else process.env.SHOWBOOK_COST_EXEMPT_EMAILS = prevExempt;
});

beforeEach(() => {
  seen.length = 0;
  userLookups = [];
  userLookupCount = 0;
  ingestResult = { events: 3 };
  ingestError = null;
  delete process.env.SHOWBOOK_COST_EXEMPT_EMAILS;
});

async function run(queue: string, data: unknown): Promise<void> {
  const handler = handlers.get(queue);
  assert.ok(handler, `handler registered for ${queue}`);
  await handler([{ id: 'job-1', name: queue, data }]);
}

describe('user-triggered ingest jobs run as the triggering user', () => {
  it('venue ingest: the ingest sees the triggering user as the cost actor', async () => {
    userLookups = [[{ id: 'user-a', email: 'a@example.com' }]];
    await run(JOBS.DISCOVER_INGEST_VENUE, { venueId: 'v1', userId: 'user-a' });
    assert.deepEqual(seen, [
      {
        fn: 'ingestVenue',
        id: 'v1',
        actor: { kind: 'user', userId: 'user-a', exempt: false },
      },
    ]);
  });

  it('performer ingest', async () => {
    userLookups = [[{ id: 'user-b', email: 'b@example.com' }]];
    await run(JOBS.DISCOVER_INGEST_PERFORMER, { performerId: 'p1', userId: 'user-b' });
    assert.deepEqual(seen, [
      {
        fn: 'ingestPerformer',
        id: 'p1',
        actor: { kind: 'user', userId: 'user-b', exempt: false },
      },
    ]);
  });

  it('region ingest', async () => {
    userLookups = [[{ id: 'user-c', email: 'c@example.com' }]];
    await run(JOBS.DISCOVER_INGEST_REGION, { regionId: 'r1', userId: 'user-c' });
    assert.deepEqual(seen, [
      {
        fn: 'ingestRegion',
        id: 'r1',
        actor: { kind: 'user', userId: 'user-c', exempt: false },
      },
    ]);
  });

  it('an exempt user still runs as themselves, flagged exempt', async () => {
    process.env.SHOWBOOK_COST_EXEMPT_EMAILS = 'Operator@Example.com';
    userLookups = [[{ id: 'op', email: 'operator@example.com' }]];
    await run(JOBS.DISCOVER_INGEST_VENUE, { venueId: 'v1', userId: 'op' });
    assert.deepEqual(seen[0]?.actor, { kind: 'user', userId: 'op', exempt: true });
  });

  it('a job with no userId runs as the system, without a user lookup', async () => {
    await run(JOBS.DISCOVER_INGEST_VENUE, { venueId: 'v1' });
    await run(JOBS.DISCOVER_INGEST_PERFORMER, { performerId: 'p1' });
    await run(JOBS.DISCOVER_INGEST_REGION, { regionId: 'r1' });
    assert.deepEqual(
      seen.map((s) => s.actor),
      [{ kind: 'system' }, { kind: 'system' }, { kind: 'system' }],
    );
    assert.equal(userLookupCount, 0);
  });

  it('a user deleted between enqueue and run: the job ends without calling anything', async () => {
    userLookups = [[], [], [], []];
    await run(JOBS.DISCOVER_INGEST_VENUE, { venueId: 'v1', userId: 'gone' });
    await run(JOBS.DISCOVER_INGEST_PERFORMER, { performerId: 'p1', userId: 'gone' });
    await run(JOBS.DISCOVER_INGEST_REGION, { regionId: 'r1', userId: 'gone' });
    await run(JOBS.SETLIST_CORPUS_FILL, { performerId: 'p1', userId: 'gone' });
    assert.deepEqual(seen, []);
    assert.equal(userLookupCount, 4);
  });

  it('the actor does not outlive the job', async () => {
    userLookups = [[{ id: 'user-a', email: 'a@example.com' }]];
    await run(JOBS.DISCOVER_INGEST_VENUE, { venueId: 'v1', userId: 'user-a' });
    assert.deepEqual(currentCostActor(), { kind: 'system' });
    // The next job in the same worker, with no user, is not charged to them.
    await run(JOBS.DISCOVER_INGEST_VENUE, { venueId: 'v2' });
    assert.deepEqual(seen[1]?.actor, { kind: 'system' });
  });

  it('a rate-limited ingest completes the job (no throw, so no pg-boss retry)', async () => {
    userLookups = [[{ id: 'user-a', email: 'a@example.com' }]];
    ingestResult = { events: 0, rateLimited: true };
    await run(JOBS.DISCOVER_INGEST_VENUE, { venueId: 'v1', userId: 'user-a' });
    assert.equal(seen.length, 1);
  });

  it('a real failure still rejects, so pg-boss retries it', async () => {
    userLookups = [[{ id: 'user-a', email: 'a@example.com' }]];
    ingestError = new Error('database is down');
    await assert.rejects(
      () => run(JOBS.DISCOVER_INGEST_VENUE, { venueId: 'v1', userId: 'user-a' }),
      /database is down/,
    );
  });

  it('a malformed job (no target id) is skipped', async () => {
    await run(JOBS.DISCOVER_INGEST_VENUE, { userId: 'user-a' });
    assert.deepEqual(seen, []);
  });
});
