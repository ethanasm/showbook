/** `http.request` from the tRPC middleware: API requests only, one per procedure. */
import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';

type Payload = Record<string, unknown> & { event?: string };
const LOGS: Payload[] = [];
const push = (payload: Payload) => LOGS.push(payload);

mock.module('@showbook/observability', {
  namedExports: { child: () => ({ info: push, warn: push, error: push, debug: () => undefined }) },
});

let trpcMod: typeof import('../trpc');
let fakeDb: typeof import('./_fake-db');

before(async () => {
  trpcMod = await import('../trpc');
  fakeDb = await import('./_fake-db');
});
beforeEach(() => {
  LOGS.length = 0;
});

const requests = () => LOGS.filter((p) => p.event === 'http.request');

function caller(extra: Record<string, unknown>) {
  const { router, publicProcedure, protectedProcedure, adminProcedure } = trpcMod;
  const inner = router({ create: protectedProcedure.mutation(() => 'ok') });
  const app = router({
    importAll: protectedProcedure.mutation(async ({ ctx }) => {
      const nested = inner.createCaller(ctx as never);
      await nested.create();
      await nested.create();
      return 'ok';
    }),
    shows: router({
      list: protectedProcedure.query(() => 'ok'),
      add: publicProcedure.input(z.object({ id: z.string() })).mutation(() => 'ok'),
    }),
    crash: publicProcedure.query(() => {
      throw new Error('boom');
    }),
    admin: adminProcedure.query(() => 'ok'),
  });
  return app.createCaller({ ...(fakeDb.fakeCtx(fakeDb.makeFakeDb()) as object), ...extra } as never);
}

describe('tRPC http.request', () => {
  it('logs the procedure as the route', async () => {
    await caller({ httpMethod: 'GET' }).shows.list();
    const [line] = requests();
    assert.equal(typeof line!.durationMs, 'number');
    assert.deepEqual(
      { ...line, durationMs: 0 },
      {
        event: 'http.request',
        method: 'GET',
        route: 'trpc/shows.list',
        status: 200,
        durationMs: 0,
        userId: 'test-user',
      },
    );
  });

  it('logs the HTTP status of a refusal, bad input and a crash', async () => {
    await assert.rejects(caller({ httpMethod: 'GET', session: null }).shows.list());
    await assert.rejects(caller({ httpMethod: 'POST' }).shows.add({} as never));
    await assert.rejects(caller({ httpMethod: 'GET' }).crash());
    await assert.rejects(caller({ httpMethod: 'GET', session: null }).admin());
    assert.deepEqual(
      requests().map((p) => [p.route, p.status]),
      [
        ['trpc/shows.list', 401],
        ['trpc/shows.add', 400],
        ['trpc/crash', 500],
        ['trpc/admin', 401],
      ],
    );
  });

  it('logs one line for a procedure that calls others through createCaller(ctx)', async () => {
    const ctx = fakeDb.fakeCtx(
      fakeDb.makeFakeDb({ selectResults: [[{ id: 'test-user' }], [{ id: 'test-user' }]] }),
    );
    await caller({ ...(ctx as object), httpMethod: 'POST' }).importAll();
    assert.deepEqual(requests().map((p) => p.route), ['trpc/importAll']);
  });

  it('stays quiet for server-side callers', async () => {
    await caller({}).shows.list();
    assert.equal(requests().length, 0);
  });
});
