/**
 * The per-user daily cap against real Postgres.
 *
 * `spend.test.ts` and `cost-cap-procedures.test.ts` run on the in-process
 * backend. Production runs on the Postgres backend, where "gated before the
 * call" has to hold across pooled connections racing each other. This file
 * repeats the claims that depend on that: a burst of concurrent charges
 * stops at the cap, the counters are durable rows, and the auth middleware
 * derives the exemption from the real users table.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/spend.integration.test.ts
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, pgClient, users } from '@showbook/db';
import { like } from 'drizzle-orm';
import { counterKey, Limit, Scope, Unit, Window } from 'mcp-budget-governor';

import { budgetBackend } from '../budget';
import { runAsSystem, runAsUser } from '../cost-actor';
import { isDailyLimitError } from '../daily-limit';
import {
  _setGroqWaitsForTests,
  chargePaidCall,
  llmWorstCaseMicros,
  reserveLlmSpend,
  skuPriceMicros,
  SPEND_LIMITS,
  userDailyUsage,
} from '../spend';
import { callerFor, withTimeout } from './_test-helpers';

const PREFIX = `spendit-${Date.now().toString(36)}`;
const ORIGINAL_FETCH = globalThis.fetch;

const ENV = [
  'SHOWBOOK_USER_DAILY_BUDGET_USD',
  'SHOWBOOK_MAX_USERS',
  'GROQ_DAILY_USD_LIMIT',
  'GOOGLE_PLACES_DAILY_USD_LIMIT',
  'SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY',
  'SHOWBOOK_PLACES_DETAILS_PER_DAY',
  'SHOWBOOK_PLACES_PHOTOS_PER_DAY',
  'SHOWBOOK_COST_EXEMPT_EMAILS',
  'GOOGLE_PLACES_API_KEY',
] as const;
const saved = new Map<string, string | undefined>();

async function cleanup(): Promise<void> {
  await db.delete(users).where(like(users.id, `${PREFIX}%`));
}

/** Settle every promise and count the daily-limit refusals; rethrow anything else. */
async function tally(calls: Array<Promise<unknown>>): Promise<{ ok: number; refused: number }> {
  const results = await Promise.allSettled(calls);
  let ok = 0;
  let refused = 0;
  for (const r of results) {
    if (r.status === 'fulfilled') ok++;
    else if (isDailyLimitError(r.reason)) refused++;
    else throw r.reason;
  }
  return { ok, refused };
}

describe('per-user daily cap on Postgres', () => {
  before(async () =>
    withTimeout(45_000, async () => {
      for (const k of ENV) saved.set(k, process.env[k]);
      await cleanup();
    }),
  );

  beforeEach(() => {
    for (const k of ENV) delete process.env[k];
    // The backstop and the app's Groq and Places limits are global counters that persist in
    // this database across test runs in the same UTC day. Size them out of the
    // way: the per-user gates are what this file tests.
    process.env.SHOWBOOK_MAX_USERS = '1000000';
    process.env.GROQ_DAILY_USD_LIMIT = '1000000';
    process.env.GOOGLE_PLACES_DAILY_USD_LIMIT = '1000000';
  });

  after(async () =>
    withTimeout(45_000, async () => {
      globalThis.fetch = ORIGINAL_FETCH;
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await cleanup();
    }),
  );

  it('1,000 concurrent Places charges stop exactly at the cap', async () => {
    process.env.SHOWBOOK_PLACES_PHOTOS_PER_DAY = '1000000';
    const userId = `${PREFIX}-burst`;
    const price = skuPriceMicros('places.photo');
    const fits = Math.floor(500_000 / price);

    const { ok, refused } = await runAsUser({ userId }, () =>
      tally(Array.from({ length: 1_000 }, () => chargePaidCall('places.photo'))),
    );

    // All-or-nothing consumes: exactly as many as fit, not one more.
    assert.equal(ok, fits);
    assert.equal(refused, 1_000 - fits);
    const usage = await userDailyUsage(userId);
    assert.equal(Math.round(usage.spentUsd * 1e6), fits * price);
    assert.ok(usage.spentUsd <= 0.5);
  });

  it('concurrent LLM reservations and Places calls together cannot pass the cap', async () => {
    process.env.SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY = '1000000';
    process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '1000000';
    const userId = `${PREFIX}-mixed`;
    const bounds = { maxInputTokens: 20_000, maxOutputTokens: 4_096 };

    await runAsUser({ userId }, () =>
      tally(
        Array.from({ length: 600 }, (_, i) => {
          if (i % 3 === 0) return chargePaidCall('places.autocomplete');
          if (i % 3 === 1) return chargePaidCall('places.details');
          // Every completion costs the most its bounds allow.
          return reserveLlmSpend('openai/gpt-oss-120b', bounds).then((charge) =>
            charge.settle({
              promptTokens: bounds.maxInputTokens,
              completionTokens: bounds.maxOutputTokens,
            }),
          );
        }),
      ),
    );

    const usage = await userDailyUsage(userId);
    assert.ok(usage.spentUsd <= 0.5, `meter at $${usage.spentUsd}`);
    assert.ok(usage.spentUsd > 0.45, `the burst should have reached the cap, got $${usage.spentUsd}`);
    // Shut for everything paid.
    await assert.rejects(
      () => runAsUser({ userId }, () => chargePaidCall('places.details')),
      isDailyLimitError,
    );
    await assert.rejects(
      () => runAsUser({ userId }, () => reserveLlmSpend('qwen/qwen3.8-27b')),
      isDailyLimitError,
    );
  });

  it("concurrent calls from many accounts stop exactly at the app's daily Groq limit", async () => {
    const model = 'openai/gpt-oss-120b';
    const bounds = { maxInputTokens: 1_000, maxOutputTokens: 1_000 };
    const cost = llmWorstCaseMicros(model, bounds);
    // Earlier runs today may have left spend on this global counter: allow ten
    // calls on top of it.
    const key = counterKey(
      new Limit({
        name: SPEND_LIMITS.groq,
        cap: 1,
        window: Window.DAY,
        scope: Scope.GLOBAL,
        unit: Unit.USD_MICROS,
      }),
      {},
      new Date(),
    );
    const before = await budgetBackend().peek(key);
    process.env.GROQ_DAILY_USD_LIMIT = String((before + cost * 10) / 1e6);
    _setGroqWaitsForTests([]);
    const { ok, refused } = await tally(
      Array.from({ length: 60 }, (_, i) =>
        runAsUser({ userId: `${PREFIX}-groq-${i}`, exempt: i % 2 === 0 }, async () => {
          const charge = await reserveLlmSpend(model, bounds);
          await charge.settle({ promptTokens: 1_000, completionTokens: 1_000 });
        }),
      ),
    );
    assert.deepEqual({ ok, refused }, { ok: 10, refused: 50 });
    assert.equal(await budgetBackend().peek(key), before + cost * 10);
  });

  it("users, exempt accounts and system work stop together at the app's daily Places limit", async () => {
    const price = skuPriceMicros('places.photo');
    const key = counterKey(
      new Limit({
        name: SPEND_LIMITS.places,
        cap: 1,
        window: Window.DAY,
        scope: Scope.GLOBAL,
        unit: Unit.USD_MICROS,
      }),
      {},
      new Date(),
    );
    const before = await budgetBackend().peek(key);
    process.env.GOOGLE_PLACES_DAILY_USD_LIMIT = String((before + price * 10) / 1e6);
    const photo = () => chargePaidCall('places.photo');
    const { ok, refused } = await tally(
      Array.from({ length: 60 }, (_, i) =>
        i % 6 === 0
          ? runAsSystem(photo)
          : runAsUser({ userId: `${PREFIX}-places-${i}`, exempt: i % 2 === 0 }, photo),
      ),
    );
    assert.deepEqual({ ok, refused }, { ok: 10, refused: 50 });
    assert.equal(await budgetBackend().peek(key), before + price * 10);
  });

  it('the meter is a durable row, not process memory', async () => {
    const userId = `${PREFIX}-durable`;
    await runAsUser({ userId }, () => chargePaidCall('places.details'));
    const rows = await pgClient.unsafe(
      `SELECT count(*)::int AS n FROM mcpbg_counters WHERE key LIKE $1`,
      [`%${userId}%`],
    );
    // The spend meter and the details sub-cap, at least.
    assert.ok(Number(rows[0]?.n) >= 2);
  });

  it('through tRPC with the real users table: sub-cap for a normal user, none for an exempt one', async () => {
    process.env.GOOGLE_PLACES_API_KEY = 'test-key';
    process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '3';
    const normal = `${PREFIX}-normal`;
    const owner = `${PREFIX}-owner`;
    await db.insert(users).values([
      { id: normal, email: `${normal}@test.local` },
      { id: owner, email: `${owner}@test.local` },
    ]);
    process.env.SHOWBOOK_COST_EXEMPT_EMAILS = `${owner.toUpperCase()}@Test.Local`;

    let detailsFetches = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (!String(input).includes('places.googleapis.com/v1/places/')) {
        throw new Error(`unexpected fetch: ${String(input)}`);
      }
      detailsFetches++;
      return new Response(JSON.stringify({ location: { latitude: 1, longitude: 2 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof globalThis.fetch;

    const asNormal = callerFor(normal).enrichment;
    for (let i = 0; i < 3; i++) await asNormal.placeDetails({ placeId: `${PREFIX}-n-${i}` });
    await assert.rejects(
      () => asNormal.placeDetails({ placeId: `${PREFIX}-n-3` }),
      (err) => isDailyLimitError(err) && err.limit === 'places',
    );
    assert.equal(detailsFetches, 3);

    const asOwner = callerFor(owner).enrichment;
    for (let i = 0; i < 8; i++) await asOwner.placeDetails({ placeId: `${PREFIX}-o-${i}` });
    assert.equal(detailsFetches, 11);
    // Exempt spend is still metered.
    assert.ok((await userDailyUsage(owner)).spentUsd > 0);
  });
});
