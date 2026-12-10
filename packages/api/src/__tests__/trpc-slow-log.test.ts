/**
 * The `trpc.slow` breadcrumb on public + protected procedures. Date.now is
 * stepped by a mock so the test drives the threshold without sleeping.
 */
import { describe, it, before, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';

interface LogCall {
  level: 'info' | 'warn' | 'error';
  payload: Record<string, unknown> & { event?: string };
}
const LOG_CALLS: LogCall[] = [];

mock.module('@showbook/observability', {
  namedExports: {
    child: () => ({
      info: (payload: LogCall['payload']) => LOG_CALLS.push({ level: 'info', payload }),
      warn: (payload: LogCall['payload']) => LOG_CALLS.push({ level: 'warn', payload }),
      error: (payload: LogCall['payload']) => LOG_CALLS.push({ level: 'error', payload }),
      debug: () => undefined,
    }),
  },
});

let trpcMod: typeof import('../trpc');
let makeFakeDb: typeof import('./_fake-db').makeFakeDb;
let fakeCtx: typeof import('./_fake-db').fakeCtx;

before(async () => {
  trpcMod = await import('../trpc');
  ({ makeFakeDb, fakeCtx } = await import('./_fake-db'));
});

/** Every Date.now() call advances the clock by `stepMs`. */
function steppedClock(stepMs: number) {
  let now = 1_000_000;
  mock.method(Date, 'now', () => (now += stepMs));
}

function slowLogs() {
  return LOG_CALLS.filter((c) => c.payload.event === 'trpc.slow');
}

beforeEach(() => {
  LOG_CALLS.length = 0;
});
afterEach(() => {
  mock.restoreAll();
});

describe('trpc.slow', () => {
  function testRouter() {
    const { router, publicProcedure, protectedProcedure } = trpcMod;
    return router({
      pub: publicProcedure.query(() => 'ok'),
      priv: protectedProcedure.query(() => 'ok'),
    });
  }

  it('logs a protected procedure that crosses the threshold', async () => {
    const caller = testRouter().createCaller(fakeCtx(makeFakeDb()) as never);
    steppedClock(trpcMod.SLOW_PROCEDURE_MS);
    assert.equal(await caller.priv(), 'ok');
    const [entry] = slowLogs();
    assert.ok(entry, 'expected a trpc.slow log');
    assert.equal(entry.level, 'info');
    assert.equal(entry.payload.path, 'priv');
    assert.equal(entry.payload.type, 'query');
    assert.equal(entry.payload.ok, true);
    assert.equal(entry.payload.userId, 'test-user');
    assert.ok((entry.payload.durationMs as number) >= trpcMod.SLOW_PROCEDURE_MS);
  });

  it('logs a slow public procedure too', async () => {
    const caller = testRouter().createCaller({ db: makeFakeDb(), session: null } as never);
    steppedClock(trpcMod.SLOW_PROCEDURE_MS);
    await caller.pub();
    assert.equal(slowLogs().length, 1);
    assert.equal(slowLogs()[0]!.payload.path, 'pub');
  });

  it('stays quiet for a fast procedure', async () => {
    const caller = testRouter().createCaller(fakeCtx(makeFakeDb()) as never);
    steppedClock(1);
    await caller.priv();
    assert.equal(slowLogs().length, 0);
  });

  it('records ok: false when the slow procedure fails (auth rejection)', async () => {
    const caller = testRouter().createCaller({ db: makeFakeDb({ authUserId: null }), session: null } as never);
    steppedClock(trpcMod.SLOW_PROCEDURE_MS);
    await assert.rejects(() => caller.priv());
    assert.equal(slowLogs().length, 1);
    assert.equal(slowLogs()[0]!.payload.ok, false);
  });
});
