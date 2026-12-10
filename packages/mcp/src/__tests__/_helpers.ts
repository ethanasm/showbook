/**
 * Test helpers for the MCP package. Tools run against the real tRPC
 * routers through `appRouter.createCaller`, over the same scripted fake DB
 * the API package's router tests use (`packages/api/src/__tests__/_fake-db.ts`),
 * extended here with scripted `db.query.<table>.findMany/findFirst` results
 * since several read procedures use Drizzle's relational API.
 *
 * Procedures that fan out in parallel (Promise.all), touch the module-level
 * `db` instead of `ctx.db`, or reach external services (pg-boss, TM) are
 * exercised with `stubCaller` instead, which fakes the caller surface itself.
 */
import { appRouter } from '@showbook/api';
import { makeFakeDb, type FakeDbOptions } from '@showbook/api/src/__tests__/_fake-db';
import type { Database } from '@showbook/db';
import type { ShowbookCaller, ToolContext } from '../tool';

export const USER_ID = 'user-1';
export const IDS = {
  phoebe: '10000000-0000-4000-8000-000000000001',
  boygenius: '10000000-0000-4000-8000-000000000002',
  hamilton: '10000000-0000-4000-8000-000000000003',
  msg: '20000000-0000-4000-8000-000000000001',
  bowery: '20000000-0000-4000-8000-000000000002',
  show1: '30000000-0000-4000-8000-000000000001',
  show2: '30000000-0000-4000-8000-000000000002',
  show3: '30000000-0000-4000-8000-000000000003',
};
export const NOW = new Date('2026-12-09T15:00:00.000Z');

export type ScriptedDb = Omit<ReturnType<typeof makeFakeDb>, 'query'> & {
  query: Record<string, { findMany: () => Promise<unknown>; findFirst: () => Promise<unknown> }>;
};

export interface ScriptOptions extends FakeDbOptions {
  /** Sequential results for `db.query.<table>.findMany`, keyed by table. */
  findMany?: Record<string, unknown[]>;
  /** Sequential results for `db.query.<table>.findFirst`, keyed by table. */
  findFirst?: Record<string, unknown[]>;
}

export function scriptedDb(opts: ScriptOptions = {}): ScriptedDb {
  const db = makeFakeDb(opts) as unknown as ScriptedDb;
  const many = Object.fromEntries(
    Object.entries(opts.findMany ?? {}).map(([k, v]) => [k, [...v]]),
  );
  const first = Object.fromEntries(
    Object.entries(opts.findFirst ?? {}).map(([k, v]) => [k, [...v]]),
  );
  db.query = new Proxy(
    {},
    {
      get(_t, table: string) {
        return {
          findMany: async () => (many[table]?.length ? many[table]!.shift() : []),
          findFirst: async () => (first[table]?.length ? first[table]!.shift() : undefined),
        };
      },
    },
  ) as ScriptedDb['query'];
  return db;
}

/** A real router caller over a scripted DB, acting as USER_ID. */
export function realCaller(db: ScriptedDb): ShowbookCaller {
  return appRouter.createCaller({
    db: db as unknown as Database,
    session: { user: { id: USER_ID } },
    ip: null,
  });
}

/** Tool context with an arbitrary (partial) caller. */
export function ctxWith(caller: unknown): ToolContext {
  return { caller: caller as ShowbookCaller, userId: USER_ID, now: () => NOW };
}

export function asDb(db: unknown): Database {
  return db as Database;
}

/** A show row in the shape `shows.list` / `shows.detail` return. */
export function showRow(over: Partial<Record<string, unknown>> & { id: string }) {
  return {
    date: '2026-03-01',
    endDate: null,
    kind: 'concert',
    state: 'past',
    seat: null,
    pricePaid: null,
    ticketCount: 1,
    tourName: null,
    productionName: null,
    notes: null,
    setlists: null,
    setlist: null,
    ticketUrl: null,
    venue: {
      id: IDS.msg,
      name: 'Madison Square Garden',
      city: 'New York',
      stateRegion: 'NY',
      country: 'US',
    },
    showPerformers: [
      {
        role: 'headliner',
        sortOrder: 0,
        characterName: null,
        performer: { id: IDS.phoebe, name: 'Phoebe Bridgers' },
      },
    ],
    ...over,
  };
}
