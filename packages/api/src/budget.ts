/**
 * The durable budget layer, backed by `mcp-budget-governor`.
 *
 * Showbook's per-minute buckets (`rate-limit.ts`) deliberately stay in-process:
 * this is a single-process deployment, those windows clear in a minute, and the
 * ~25 synchronous call sites are not worth an async migration that a missed
 * `await` would silently bypass. What moves here is the layer where durability
 * and global scope actually matter — the ceilings denominated in days and
 * dollars:
 *
 * - **Per-user daily LLM call quota** and the **bulk-scan hourly quota**, which
 *   previously lived in the in-process Map and reset to zero on every deploy —
 *   a redeploy handed every user a fresh 50-call day.
 * - **The per-user daily spend cap in USD** (`spend.ts`, built on the governor
 *   and price tables exported from here): every paid call, Groq and Google
 *   Places alike, is charged to the user who caused it and refused once that
 *   user reaches the cap. The deployment-wide ceiling that used to be the only
 *   dollar limit survives as a backstop sized at max users x the per-user cap.
 * - **The iTunes lookup limit**, which is Apple's ~20/min per *IP* — global for
 *   this deployment — but was enforced per user, so users could collectively
 *   blow through it.
 *
 * Counters live in Postgres (`mcpbg_counters` + three functions, schema owned
 * and auto-created by the library the same way pg-boss owns its schema) via the
 * one pool `@showbook/db` already runs. Without `DATABASE_URL` — unit tests,
 * offline dev — the governor falls back to the in-process backend, mirroring
 * the observability package's "must work with the env unset" rule.
 */

import {
  BackendUnavailable,
  FailMode,
  Governor,
  Limit,
  MemoryBackend,
  Policy,
  PostgresBackend,
  PriceTable,
  Scope,
  Window,
  type Backend,
  type Context,
} from 'mcp-budget-governor';
import { TRPCError } from '@trpc/server';
import { pgClient } from '@showbook/db';
import { child } from '@showbook/observability';
import { currentCostActor } from './cost-actor';
import { DailyLimitError } from './daily-limit';

export const budgetLog = child({ component: 'budget-governor' });
const log = budgetLog;

export function readPositiveNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Groq models this app calls: list price in dollars per Mtok (input, output)
 * and the hard token limits Groq publishes for the model.
 *
 * Read from console.groq.com/docs/models on 2026-12-12. The limits are what
 * make the per-user cap strict rather than approximate: an LLM call's cost is
 * unknown until it returns, so `spend.ts` reserves the model's worst case
 * (a full context window in, the maximum completion out) before the call and
 * settles to the real figure after. A call can never cost more than was
 * reserved for it, so a user's meter can never pass the cap.
 *
 * An unknown model *raises* rather than pricing at zero, so adding a model to
 * `groq.ts` without pricing it here fails loudly on the first call instead of
 * silently uncapping that path.
 */
export const GROQ_MODELS: Readonly<
  Record<
    string,
    { inputPerMtok: number; outputPerMtok: number; contextWindow: number; maxCompletion: number }
  >
> = Object.freeze({
  'openai/gpt-oss-120b': {
    inputPerMtok: 0.33,
    outputPerMtok: 0.71,
    contextWindow: 131_072,
    maxCompletion: 65_536,
  },
  'qwen/qwen3.8-27b': {
    inputPerMtok: 0.8,
    outputPerMtok: 4.0,
    contextWindow: 131_072,
    maxCompletion: 16_384,
  },
});

export const GROQ_PRICES = PriceTable.of(
  Object.fromEntries(
    Object.entries(GROQ_MODELS).map(([model, m]) => [model, [m.inputPerMtok, m.outputPerMtok]]),
  ),
);

const LIMIT_NAMES = {
  llmDaily: 'llm_daily',
  bulkScanHourly: 'bulk_scan_hourly',
  itunesMinute: 'itunes_lookups',
} as const;

/**
 * One backend for the process. Postgres when a database is configured (the
 * durable path — prod, dev stacks, integration tests), in-process otherwise
 * (unit tests, offline dev). The selection is at module load: showbook boots
 * with or without a database, never both.
 */
function makeBackend(): Backend {
  if (!process.env.DATABASE_URL) return new MemoryBackend();
  return new PostgresBackend({
    // postgres-js: `unsafe` with params uses the extended protocol (single
    // statement); without params it must use the simple protocol so the
    // multi-statement schema file can run.
    query: (text, params) =>
      params.length > 0 ? pgClient.unsafe(text, params as never[]) : pgClient.unsafe(text),
  });
}

let backend = makeBackend();

/** The process backend, for `spend.ts` (releasing a sub-cap unit by key). */
export function budgetBackend(): Backend {
  return backend;
}

/**
 * Test hook: swap the process backend (a throwing one, to prove the spend
 * limits fail closed). Returns a function that restores the previous one.
 */
export function _setBudgetBackendForTests(next: Backend): () => void {
  const previous = backend;
  backend = next;
  schemaReady = null;
  return () => {
    backend = previous;
    schemaReady = null;
  };
}

/**
 * Test hook, following setlistfm.ts's `_resetRateLimitState` precedent: global
 * limits share one counter per window across a whole test file, so tests that
 * assert exact admission counts reset it first. On the in-process backend
 * `close()` clears the counter map; on Postgres it is a no-op by design —
 * tests that need resets run without DATABASE_URL.
 */
export async function _resetBudgetCountersForTests(): Promise<void> {
  await backend.close();
}

/**
 * Idempotent, awaited once per process before the first counter touch.
 * Resolves to whether the counter store is usable. It never rejects: the
 * count-based limiters below count in memory while the store is broken
 * (`admitCount`). The spend meter (`spend.ts`) does the opposite and
 * refuses a paid call when this is false.
 */
let schemaReady: Promise<boolean> | null = null;
export function ensureReady(): Promise<boolean> {
  if (!schemaReady) {
    schemaReady =
      backend instanceof PostgresBackend
        ? backend.ensureSchema().then(
            () => true,
            (err: unknown) => {
              // Don't cache a failed boot: clear so the next call retries.
              schemaReady = null;
              log.warn({ err, event: 'budget.schema_init_failed' }, 'mcpbg schema init failed');
              return false;
            },
          )
        : Promise.resolve(true);
  }
  return schemaReady;
}

/**
 * Whether the counters can be written right now, for the health check.
 * `ensureReady` remembers a success for the life of the process, so this also
 * does a write that adds nothing.
 */
export async function countersUsable(): Promise<boolean> {
  if (!(await ensureReady())) return false;
  try {
    await backend.accumulate('health:cost_meter', 0, 1, 60);
    return true;
  } catch (err) {
    log.warn({ err, event: 'budget.probe_failed' }, 'Budget counter probe failed');
    return false;
  }
}

const governorLogger = {
  info: (message: string, fields?: Record<string, unknown>) => log.info(fields ?? {}, message),
  warn: (message: string, fields?: Record<string, unknown>) => log.warn(fields ?? {}, message),
};

export function governorFor(...limits: Limit[]): Governor {
  return governorOn(backend, limits);
}

function governorOn(on: Backend, limits: Limit[]): Governor {
  // Per-call policies, because the caps are env-derived at call time (tests
  // override them per test). A few small frozen objects per call.
  //
  // No local fallback: the library's fallback counter lives on the Governor,
  // and this builds a new one per call, so it would be an empty counter
  // every time and admit everything. A fail-open limit with a broken store
  // is waved through (and logged); a fail-closed one throws
  // `BackendUnavailable`.
  return new Governor(Policy.of(...limits), {
    backend: on,
    prices: GROQ_PRICES,
    logger: governorLogger,
    localFallback: false,
  });
}

/**
 * Where the count-based limits count while Postgres can't: one in-process
 * store for the life of the process.
 *
 * These limits used to fail open, which is what turned a missing file in the
 * production image into two weeks (2026-12) with no daily call quota, no
 * bulk-scan quota and no Ticketmaster share for anyone. Counting in memory is
 * weaker than Postgres (a restart clears it, and it starts from zero when the
 * store breaks part-way through a day) but it is a limit, and a broken
 * database still does not turn a request into a 500.
 */
const fallbackBackend = new MemoryBackend();

/**
 * Take one unit from a count-based limit. Returns whether it was admitted.
 * Never throws and never fails open.
 */
export async function admitCount(limit: Limit, context: Context): Promise<boolean> {
  if (await ensureReady()) {
    try {
      return (await governorFor(limit).check(context)).allowed;
    } catch (err) {
      if (!(err instanceof BackendUnavailable)) throw err;
    }
  }
  return (await governorOn(fallbackBackend, [limit]).check(context)).allowed;
}

/**
 * Count-based limits are declared fail-closed so the library reports a broken
 * store to `admitCount` instead of waving the call through.
 */
export const COUNT_FAIL_MODE = FailMode.CLOSED;

const tooMany = (message: string) =>
  new TRPCError({ code: 'TOO_MANY_REQUESTS', message });

/**
 * Gated consume of one unit against a limit; throws TRPCError when refused.
 * Counts in memory when the backend errors (`admitCount`).
 */
async function consumeOrThrow(
  limit: Limit,
  context: Context,
  refusal: string | (() => Error),
): Promise<void> {
  if (!(await admitCount(limit, context))) throw typeof refusal === 'string' ? tooMany(refusal) : refusal();
}

/** Per-user daily LLM call quota. Durable: survives redeploys now. */
export async function enforceLLMCallQuota(userId: string, max: number): Promise<void> {
  // An exempt account (SHOWBOOK_COST_EXEMPT_EMAILS) skips every daily limit,
  // not only the dollar one.
  const actor = currentCostActor();
  if (actor.kind === 'user' && actor.exempt && actor.userId === userId) return;
  await consumeOrThrow(
    new Limit({
      name: LIMIT_NAMES.llmDaily,
      cap: max,
      window: Window.DAY,
      scope: Scope.USER,
      failMode: COUNT_FAIL_MODE,
    }),
    { user: userId },
    () => new DailyLimitError('ai'),
  );
}

/** Per-user hourly bulk-scan quota. */
export async function enforceBulkScanQuota(userId: string, max: number): Promise<void> {
  await consumeOrThrow(
    new Limit({
      name: LIMIT_NAMES.bulkScanHourly,
      cap: max,
      window: Window.HOUR,
      scope: Scope.USER,
      failMode: COUNT_FAIL_MODE,
    }),
    { user: userId },
    'Bulk-scan rate limit exceeded; please slow down.',
  );
}

/**
 * The deployment-wide iTunes lookup limit. Apple throttles ~20/min per IP, and
 * this deployment is one IP — scoping this per user (as it was) let users
 * collectively exceed it. Returns whether the caller should skip, mirroring
 * the `isRateLimited` shape the call site branches on.
 */
export async function isItunesLookupLimited(): Promise<boolean> {
  const limit = new Limit({
    name: LIMIT_NAMES.itunesMinute,
    cap: readPositiveNumber('SHOWBOOK_ITUNES_LOOKUPS_PER_MINUTE', 20),
    window: Window.MINUTE,
    scope: Scope.GLOBAL,
    failMode: COUNT_FAIL_MODE,
  });
  return !(await admitCount(limit, {}));
}
