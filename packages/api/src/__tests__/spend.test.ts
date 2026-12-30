/**
 * The per-user daily spend cap (`spend.ts`).
 *
 * The property under test is the owner's rule: no user can cost more than
 * the cap in a day through any mix of paid calls, one user's cap is not
 * another's, exempt accounts skip the per-user limits, and Groq and
 * Google Places each have a daily limit for the whole app that nothing skips. These run without DATABASE_URL, so
 * the governor sits on the in-process backend; the semantics (gated consume,
 * reserve/settle) are the same ones the Postgres backend implements, and
 * `spend.integration.test.ts` repeats the headline property against real
 * Postgres under concurrency.
 *
 * Counters are per (user, UTC day), so every test uses its own user id. The
 * global counters (system allowance, backstop) are reset between tests.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import type { Backend } from 'mcp-budget-governor';

import { countersUsable, _resetBudgetCountersForTests, _setBudgetBackendForTests, GROQ_MODELS } from '../budget';
import { runAsSystem, runAsUser } from '../cost-actor';
import { DailyLimitError, isDailyLimitError } from '../daily-limit';
import {
  backstopBudgetUsd,
  _setGroqWaitsForTests,
  chargePaidCall,
  groqDailyBudgetUsd,
  llmWorstCaseMicros,
  maxUsers,
  placesDailyBudgetUsd,
  placesSubcap,
  reserveLlmSpend,
  skuPriceMicros,
  takeTicketmasterCall,
  tmUserDailyShare,
  tmUsersDailyPool,
  userDailyBudgetUsd,
  userDailyUsage,
  type PaidSku,
} from '../spend';

const ENV_KEYS = [
  'SHOWBOOK_USER_DAILY_BUDGET_USD',
  'SHOWBOOK_SYSTEM_DAILY_BUDGET_USD',
  'SHOWBOOK_MAX_USERS',
  'GROQ_DAILY_USD_LIMIT',
  'GOOGLE_PLACES_DAILY_USD_LIMIT',
  'SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY',
  'SHOWBOOK_PLACES_DETAILS_PER_DAY',
  'SHOWBOOK_PLACES_PHOTOS_PER_DAY',
  'SHOWBOOK_TM_DAILY_QUOTA',
  'SHOWBOOK_TM_CRON_RESERVE',
  'SHOWBOOK_TM_CALLS_PER_USER_PER_DAY',
];

beforeEach(async () => {
  for (const key of ENV_KEYS) delete process.env[key];
  _setGroqWaitsForTests([]);
  await _resetBudgetCountersForTests();
});

const TEXT = 'openai/gpt-oss-120b';
const VISION = 'qwen/qwen3.8-27b';
const SKUS: PaidSku[] = ['places.autocomplete', 'places.details', 'places.photo'];

let userSeq = 0;
function freshUser(label: string): string {
  userSeq += 1;
  return `spend-test-${label}-${userSeq}`;
}

function asUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return runAsUser({ userId }, fn);
}

async function refusedWith(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (err) {
    if (isDailyLimitError(err)) return err.limit;
    throw err;
  }
}

/** Lift the Places sub-caps out of the way so the dollar cap is what binds. */
function liftPlacesSubcaps(): void {
  process.env.SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY = '1000000';
  process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '1000000';
  process.env.SHOWBOOK_PLACES_PHOTOS_PER_DAY = '1000000';
}

/** Deterministic PRNG so a failing mix can be replayed. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('config', () => {
  it('defaults: $0.50 per user, 100 users, backstop = users x cap + system allowance', () => {
    assert.equal(userDailyBudgetUsd(), 0.5);
    assert.equal(maxUsers(), 100);
    assert.equal(backstopBudgetUsd(), 100 * 0.5 + 2);
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = '1.5';
    process.env.SHOWBOOK_MAX_USERS = '10';
    process.env.SHOWBOOK_SYSTEM_DAILY_BUDGET_USD = '3';
    assert.equal(backstopBudgetUsd(), 10 * 1.5 + 3);
  });

  it('prices each Places call at list price, in USD millionths', () => {
    assert.equal(skuPriceMicros('places.autocomplete'), 2_830);
    assert.equal(skuPriceMicros('places.details'), 5_000);
    assert.equal(skuPriceMicros('places.photo'), 7_000);
  });

  it('prices Groq at the 2026-12-12 list prices', () => {
    assert.deepEqual(
      [GROQ_MODELS[TEXT].inputPerMtok, GROQ_MODELS[TEXT].outputPerMtok],
      [0.33, 0.71],
    );
    assert.deepEqual(
      [GROQ_MODELS[VISION].inputPerMtok, GROQ_MODELS[VISION].outputPerMtok],
      [0.8, 4.0],
    );
    // 1M in + 1M out would be $1.04; the worst case is bounded by the model's
    // context window and completion limit instead.
    assert.equal(
      llmWorstCaseMicros(TEXT),
      Math.ceil((131_072 * 330_000 + 65_536 * 710_000) / 1_000_000),
    );
    // Caller bounds shrink it; they never grow it past the model's limits.
    assert.equal(
      llmWorstCaseMicros(TEXT, { maxInputTokens: 10_000, maxOutputTokens: 4_096 }),
      Math.ceil((10_000 * 330_000 + 4_096 * 710_000) / 1_000_000),
    );
    assert.equal(
      llmWorstCaseMicros(TEXT, { maxInputTokens: 10 ** 9, maxOutputTokens: 10 ** 9 }),
      llmWorstCaseMicros(TEXT),
    );
  });

  it('an unpriced model raises instead of running unmetered', async () => {
    await assert.rejects(() => asUser(freshUser('unpriced'), () => reserveLlmSpend('groq/new-model')));
  });
});

describe('Places sub-caps (defaults: 100 autocomplete, 20 details, 20 photos)', () => {
  for (const sku of SKUS) {
    it(`${sku}: admits the sub-cap, refuses the next, and costs under the spend cap`, async () => {
      const user = freshUser(sku);
      const cap = placesSubcap(sku);
      for (let i = 0; i < cap; i++) await asUser(user, () => chargePaidCall(sku));
      assert.equal(await refusedWith(() => asUser(user, () => chargePaidCall(sku))), 'places');

      const usage = await userDailyUsage(user);
      // The refused call was not charged.
      assert.equal(Math.round(usage.spentUsd * 1e6), cap * skuPriceMicros(sku));
      assert.ok(usage.spentUsd < 2);
    });
  }

  it('a user who maxes every Places sub-cap has spent about $0.52', async () => {
    // Just over the default $0.50 cap, so raise it to see the sub-caps alone.
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = '1';
    const user = freshUser('all-places');
    for (const sku of SKUS) {
      for (let i = 0; i < placesSubcap(sku); i++) await asUser(user, () => chargePaidCall(sku));
    }
    const usage = await userDailyUsage(user);
    assert.equal(Math.round(usage.spentUsd * 1e6), 100 * 2_830 + 20 * 5_000 + 20 * 7_000);
    for (const sku of SKUS) {
      assert.equal(await refusedWith(() => asUser(user, () => chargePaidCall(sku))), 'places');
    }
  });

  it('sub-caps are env-tunable', async () => {
    process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '3';
    const user = freshUser('tuned');
    for (let i = 0; i < 3; i++) await asUser(user, () => chargePaidCall('places.details'));
    assert.equal(
      await refusedWith(() => asUser(user, () => chargePaidCall('places.details'))),
      'places',
    );
  });
});

describe('the cap: no mix of paid calls takes a user past $0.50/day', () => {
  /**
   * Spend as an adversary would: a random mix of Places calls and LLM calls,
   * each LLM call settling at the most its reservation allows, until every
   * kind of call is refused. Returns the user's final meter in micros.
   */
  async function spendUntilRefused(user: string, seed: number): Promise<number> {
    const rand = mulberry32(seed);
    const refused = new Set<string>();
    const kinds = [...SKUS, 'llm.text', 'llm.vision'] as const;
    let guard = 0;
    while (refused.size < kinds.length) {
      if (++guard > 200_000) throw new Error('spend loop did not terminate');
      const kind = kinds[Math.floor(rand() * kinds.length)];
      try {
        await asUser(user, async () => {
          if (kind === 'llm.text' || kind === 'llm.vision') {
            const model = kind === 'llm.text' ? TEXT : VISION;
            const spec = GROQ_MODELS[model];
            // Sometimes a bounded call, sometimes the model's full worst case.
            const bounded = rand() < 0.7;
            const maxIn = bounded ? 1_000 + Math.floor(rand() * 20_000) : spec.contextWindow;
            const maxOut = bounded ? 4_096 : spec.maxCompletion;
            const charge = await reserveLlmSpend(model, {
              maxInputTokens: maxIn,
              maxOutputTokens: maxOut,
            });
            // The provider reports the maximum the bounds allow.
            await charge.settle({ promptTokens: maxIn, completionTokens: maxOut });
          } else {
            await chargePaidCall(kind);
          }
        });
      } catch (err) {
        if (!isDailyLimitError(err)) throw err;
        assert.equal(err.limit, 'spend');
        refused.add(kind);
      }
    }
    const usage = await userDailyUsage(user);
    return Math.round(usage.spentUsd * 1e6);
  }

  for (const seed of [1, 2, 3, 4, 5]) {
    it(`random mix, seed ${seed}: the meter stops at or under $0.50`, async () => {
      liftPlacesSubcaps();
      const user = freshUser(`mix-${seed}`);
      const spent = await spendUntilRefused(user, seed);
      assert.ok(spent <= 500_000, `spent ${spent} micros, over the $0.50 cap`);
      // And the cap was actually reached, not merely approached: less than
      // one autocomplete request of headroom is left.
      assert.ok(spent > 500_000 - skuPriceMicros('places.autocomplete'));

      // Everything paid is now refused until the reset.
      for (const sku of SKUS) {
        assert.equal(await refusedWith(() => asUser(user, () => chargePaidCall(sku))), 'spend');
      }
      assert.equal(await refusedWith(() => asUser(user, () => reserveLlmSpend(TEXT))), 'spend');
    });
  }

  it('with default sub-caps, Places and then LLM calls together stop at the cap', async () => {
    const user = freshUser('default-mix');
    const spent = await spendUntilRefusedDefault(user);
    assert.ok(spent <= 500_000);
  });

  async function spendUntilRefusedDefault(user: string): Promise<number> {
    for (const sku of SKUS) {
      for (;;) {
        const refusal = await refusedWith(() => asUser(user, () => chargePaidCall(sku)));
        if (refusal) break;
      }
    }
    for (;;) {
      const refusal = await refusedWith(() =>
        asUser(user, async () => {
          const charge = await reserveLlmSpend(TEXT, { maxInputTokens: 12_000, maxOutputTokens: 4_096 });
          await charge.settle({ promptTokens: 12_000, completionTokens: 4_096 });
        }),
      );
      if (refusal) {
        assert.equal(refusal, 'spend');
        break;
      }
    }
    return Math.round((await userDailyUsage(user)).spentUsd * 1e6);
  }

  it('concurrent calls cannot overshoot: 2,000 parallel charges stop at the cap', async () => {
    liftPlacesSubcaps();
    const user = freshUser('concurrent');
    const results = await Promise.allSettled(
      Array.from({ length: 2_000 }, (_, i) =>
        asUser(user, async () => {
          if (i % 4 === 0) {
            const charge = await reserveLlmSpend(TEXT, { maxInputTokens: 8_000, maxOutputTokens: 4_096 });
            await charge.settle({ promptTokens: 8_000, completionTokens: 4_096 });
          } else {
            await chargePaidCall(SKUS[i % 3]);
          }
        }),
      ),
    );
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.ok(rejected.length > 0, 'expected some calls to be refused');
    for (const r of rejected) {
      assert.ok((r as PromiseRejectedResult).reason instanceof DailyLimitError);
    }
    const spent = Math.round((await userDailyUsage(user)).spentUsd * 1e6);
    assert.ok(spent <= 500_000, `spent ${spent} micros`);
  });

  it('an in-flight LLM call holds its worst case, so parallel calls cannot share headroom', async () => {
    const user = freshUser('inflight');
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = '0.10';
    // One unbounded text call reserves ~$0.09 of the $0.10.
    const first = await asUser(user, () => reserveLlmSpend(TEXT));
    assert.equal(await refusedWith(() => asUser(user, () => reserveLlmSpend(TEXT))), 'spend');
    // It settles small, and the headroom comes back.
    await first.settle({ promptTokens: 2_000, completionTokens: 300 });
    const second = await asUser(user, () => reserveLlmSpend(TEXT));
    await second.settle(null);
    const spent = Math.round((await userDailyUsage(user)).spentUsd * 1e6);
    assert.equal(spent, Math.ceil((2_000 * 330_000 + 300 * 710_000) / 1_000_000));
  });

  it('a failed LLM call (no completion) is charged nothing', async () => {
    const user = freshUser('failed-llm');
    const charge = await asUser(user, () => reserveLlmSpend(TEXT));
    await charge.settle(null);
    await charge.settle({ promptTokens: 999_999, completionTokens: 999_999 }); // idempotent
    assert.equal((await userDailyUsage(user)).spentUsd, 0);
  });

  it('the cap is env-tunable', async () => {
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = '0.01';
    const user = freshUser('tiny-cap');
    await asUser(user, () => chargePaidCall('places.details')); // $0.005
    await asUser(user, () => chargePaidCall('places.details')); // $0.010
    assert.equal(
      await refusedWith(() => asUser(user, () => chargePaidCall('places.autocomplete'))),
      'spend',
    );
  });
});

describe('separate caps', () => {
  it('one user at their cap does not affect another user', async () => {
    liftPlacesSubcaps();
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = '0.05';
    const heavy = freshUser('heavy');
    const light = freshUser('light');
    for (;;) {
      if (await refusedWith(() => asUser(heavy, () => chargePaidCall('places.photo')))) break;
    }
    await asUser(light, () => chargePaidCall('places.photo'));
    await asUser(light, async () => (await reserveLlmSpend(TEXT, { maxInputTokens: 1_000, maxOutputTokens: 512 })).settle({ promptTokens: 500, completionTokens: 100 }));
    assert.ok((await userDailyUsage(light)).spentUsd > 0);
  });

  it('system work draws on its own allowance, not on users, and vice versa', async () => {
    liftPlacesSubcaps();
    process.env.SHOWBOOK_SYSTEM_DAILY_BUDGET_USD = '0.02';
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = '0.02';
    // System exhausts its allowance ($0.02 = 4 details calls).
    for (let i = 0; i < 4; i++) await runAsSystem(() => chargePaidCall('places.details'));
    assert.equal(await refusedWith(() => runAsSystem(() => chargePaidCall('places.details'))), 'deployment');
    // With no actor set at all, the default is the system allowance too.
    assert.equal(await refusedWith(() => chargePaidCall('places.details')), 'deployment');
    // A user is unaffected...
    const user = freshUser('beside-system');
    for (let i = 0; i < 4; i++) await asUser(user, () => chargePaidCall('places.details'));
    // ...and the user's own exhaustion is theirs alone.
    assert.equal(await refusedWith(() => asUser(user, () => chargePaidCall('places.details'))), 'spend');
  });
});

describe('exempt accounts', () => {
  it('are not refused by the spend cap or the Places sub-caps, and are still metered', async () => {
    const owner = freshUser('owner');
    const run = <T>(fn: () => Promise<T>) => runAsUser({ userId: owner, exempt: true }, fn);
    // 500 photo fetches = $3.50, past both the $0.50 cap and the photo sub-cap.
    process.env.GOOGLE_PLACES_DAILY_USD_LIMIT = '10';
    for (let i = 0; i < 500; i++) await run(() => chargePaidCall('places.photo'));
    const charge = await run(() => reserveLlmSpend(VISION));
    await charge.settle({ promptTokens: 100_000, completionTokens: 16_000 });
    const usage = await userDailyUsage(owner);
    assert.ok(usage.spentUsd > 3.5);
    // Still not refused afterwards.
    await run(() => chargePaidCall('places.autocomplete'));
  });

  it('exempt spend does not count toward the deployment backstop', async () => {
    liftPlacesSubcaps();
    process.env.SHOWBOOK_MAX_USERS = '1';
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = '0.01';
    process.env.SHOWBOOK_SYSTEM_DAILY_BUDGET_USD = '0.01';
    // Backstop = 1 x $0.01 + $0.01 = $0.02. The owner spends $0.70.
    const owner = freshUser('owner-backstop');
    for (let i = 0; i < 100; i++) {
      await runAsUser({ userId: owner, exempt: true }, () => chargePaidCall('places.photo'));
    }
    // A normal user is still served.
    await asUser(freshUser('normal'), () => chargePaidCall('places.details'));
  });
});

describe("the whole app's daily Groq limit", () => {
  const BOUNDS = { maxInputTokens: 1_000, maxOutputTokens: 1_000 };
  const FULL = { promptTokens: 1_000, completionTokens: 1_000 };
  const COST = llmWorstCaseMicros(TEXT, BOUNDS);
  const limitTo = (calls: number) => {
    process.env.GROQ_DAILY_USD_LIMIT = String((COST * calls) / 1e6);
  };
  const reserve = () => reserveLlmSpend(TEXT, BOUNDS);
  const asOwner = <T>(fn: () => Promise<T>) =>
    runAsUser({ userId: 'groq-limit-owner', exempt: true }, fn);

  it('defaults to $1 and follows its setting', () => {
    assert.equal(groqDailyBudgetUsd(), 1);
    process.env.GROQ_DAILY_USD_LIMIT = '2.5';
    assert.equal(groqDailyBudgetUsd(), 2.5);
  });

  it('counts users, system work and exempt accounts together, then refuses all three', async () => {
    limitTo(3);
    for (const run of [
      <T>(fn: () => Promise<T>) => asUser(freshUser('groq'), fn),
      runAsSystem,
      asOwner,
    ]) {
      await (await run(reserve)).settle(FULL);
    }
    assert.equal(await refusedWith(() => asUser(freshUser('groq'), reserve)), 'ai');
    assert.equal(await refusedWith(() => runAsSystem(reserve)), 'ai');
    assert.equal(await refusedWith(() => asOwner(reserve)), 'ai');
    // Only Groq is paused.
    await asUser(freshUser('groq'), () => chargePaidCall('places.details'));
  });

  it('says AI is paused for everyone until tomorrow', async () => {
    limitTo(0.5);
    await assert.rejects(
      () => asUser(freshUser('groq'), reserve),
      (err) =>
        err instanceof DailyLimitError &&
        /AI features are paused for everyone until tomorrow/.test(err.message) &&
        /resets at midnight UTC/.test(err.message),
    );
  });

  it('gives back what a call did not use, on every kind of account', async () => {
    limitTo(1);
    // Each reservation takes the whole limit, so the next only fits if the
    // one before it was handed back.
    for (let i = 0; i < 3; i++) {
      await (await asUser(freshUser('groq'), reserve)).settle(null);
      await (await asOwner(reserve)).settle(null);
      await (await runAsSystem(reserve)).settle(null);
    }
    await (await asOwner(reserve)).keepWorstCase();
    assert.equal(await refusedWith(() => asUser(freshUser('groq'), reserve)), 'ai');
  });

  it('keeps the worst case of a call whose cost is unknown', async () => {
    limitTo(1);
    const charge = await asUser(freshUser('groq'), reserve);
    await charge.keepWorstCase();
    await charge.settle(null); // too late to change it
    assert.equal(await refusedWith(() => runAsSystem(reserve)), 'ai');
  });

  it('a refusal costs the user nothing, and their own cap takes nothing from the app', async () => {
    limitTo(1);
    const held = await runAsSystem(reserve);
    const user = freshUser('groq-refused');
    assert.equal(await refusedWith(() => asUser(user, reserve)), 'ai');
    assert.equal((await userDailyUsage(user)).spentUsd, 0);
    await held.settle(null);

    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = String(COST / 2 / 1e6);
    assert.equal(await refusedWith(() => asUser(user, reserve)), 'spend');
    await runAsSystem(reserve); // the whole limit is still there
  });

  it('waits for running calls to hand back what they hold', async () => {
    limitTo(1);
    _setGroqWaitsForTests([5, 200]);
    const held = await runAsSystem(reserve);
    const waiting = asUser(freshUser('groq'), reserve);
    setTimeout(() => void held.settle(null), 50);
    await (await waiting).settle(FULL);
    // The money is really spent now, so the next call is refused without waiting.
    _setGroqWaitsForTests([60_000]);
    assert.equal(await refusedWith(() => runAsSystem(reserve)), 'ai');
  });

  it('holds under concurrency', async () => {
    limitTo(10);
    const results = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        refusedWith(async () => {
          const run = i % 2 ? asOwner : <T>(fn: () => Promise<T>) => asUser(freshUser('groq-many'), fn);
          await (await run(reserve)).settle(FULL);
        }),
      ),
    );
    assert.equal(results.filter((r) => r === null).length, 10);
    assert.equal(results.filter((r) => r === 'ai').length, 50);
  });
});

describe("the whole app's daily Google Places limit", () => {
  const PRICE = skuPriceMicros('places.photo');
  const limitTo = (photos: number) => {
    process.env.GOOGLE_PLACES_DAILY_USD_LIMIT = String((PRICE * photos) / 1e6);
  };
  const photo = () => chargePaidCall('places.photo');
  const asOwner = <T>(fn: () => Promise<T>) =>
    runAsUser({ userId: 'places-limit-owner', exempt: true }, fn);

  it('defaults to $3 and follows its setting', () => {
    assert.equal(placesDailyBudgetUsd(), 3);
    process.env.GOOGLE_PLACES_DAILY_USD_LIMIT = '1.5';
    assert.equal(placesDailyBudgetUsd(), 1.5);
  });

  it('counts autocomplete, details and photos together up to $3, across users', async () => {
    // Otherwise the personal cap refuses first.
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = '1';
    let spent = 0;
    outer: for (;;) {
      const user = freshUser('places-many');
      for (const sku of SKUS) {
        for (let i = 0; i < placesSubcap(sku); i++) {
          if (await refusedWith(() => asUser(user, () => chargePaidCall(sku)))) break outer;
          spent += skuPriceMicros(sku);
        }
      }
    }
    assert.ok(spent <= 3_000_000, `spent ${spent} micros`);
    assert.ok(spent > 3_000_000 - PRICE);
  });

  it('counts users, system work and exempt accounts together, then refuses all three', async () => {
    limitTo(3);
    await asUser(freshUser('places'), photo);
    await runAsSystem(photo);
    await asOwner(photo);
    assert.equal(await refusedWith(() => asUser(freshUser('places'), photo)), 'places');
    assert.equal(await refusedWith(() => runAsSystem(photo)), 'places');
    assert.equal(await refusedWith(() => asOwner(photo)), 'places');
    // Only Places is paused.
    await (await asUser(freshUser('places'), () => reserveLlmSpend(TEXT))).settle(null);
  });

  it('says venue search is paused for everyone until tomorrow', async () => {
    limitTo(0.5);
    await assert.rejects(
      () => asUser(freshUser('places'), photo),
      (err) =>
        err instanceof DailyLimitError &&
        /venue search is paused for everyone until tomorrow/.test(err.message),
    );
  });

  it("a refusal costs the user nothing: not their dollars, not one of their photos", async () => {
    limitTo(1);
    process.env.SHOWBOOK_PLACES_PHOTOS_PER_DAY = '1';
    await runAsSystem(photo);
    const user = freshUser('places-refused');
    assert.equal(await refusedWith(() => asUser(user, photo)), 'places');
    assert.equal((await userDailyUsage(user)).spentUsd, 0);
    limitTo(2);
    await asUser(user, photo);
  });

  it("a user's own cap takes nothing from the app", async () => {
    limitTo(2);
    process.env.SHOWBOOK_PLACES_PHOTOS_PER_DAY = '1';
    const user = freshUser('places-own-cap');
    await asUser(user, photo);
    for (let i = 0; i < 3; i++) assert.equal(await refusedWith(() => asUser(user, photo)), 'places');
    await runAsSystem(photo); // the other half is still there
  });

  it('holds under concurrency', async () => {
    limitTo(10);
    const results = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        refusedWith(() => (i % 2 ? asOwner(photo) : asUser(freshUser('places-burst'), photo))),
      ),
    );
    assert.equal(results.filter((r) => r === null).length, 10);
    assert.equal(results.filter((r) => r === 'places').length, 50);
  });
});

describe('deployment backstop', () => {
  it('trips only when capped spend exceeds users x cap + system allowance, then sheds capped actors', async () => {
    liftPlacesSubcaps();
    // Admit "1 user" on paper, then let three users spend: the situation the
    // backstop exists for (more accounts than the admission gate allows).
    process.env.SHOWBOOK_MAX_USERS = '1';
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = '0.01';
    process.env.SHOWBOOK_SYSTEM_DAILY_BUDGET_USD = '0.01';
    // Backstop = $0.02. Each user can spend $0.01 (2 details calls).
    for (const label of ['a', 'b']) {
      const user = freshUser(`backstop-${label}`);
      for (let i = 0; i < 2; i++) await asUser(user, () => chargePaidCall('places.details'));
    }
    // $0.02 spent: at the cap, not over it. One more capped call crosses it...
    const third = freshUser('backstop-c');
    await asUser(third, () => chargePaidCall('places.details'));
    // ...and from then on capped actors are shed, users and system alike.
    assert.equal(
      await refusedWith(() => asUser(third, () => chargePaidCall('places.autocomplete'))),
      'deployment',
    );
    assert.equal(await refusedWith(() => runAsSystem(() => reserveLlmSpend(TEXT))), 'deployment');
    // Exempt accounts are not shed.
    await runAsUser({ userId: freshUser('backstop-owner'), exempt: true }, () =>
      chargePaidCall('places.autocomplete'),
    );
  });
});

describe('Ticketmaster per-user daily share', () => {
  it('defaults to 120 calls per user per day, more where an even split is larger', () => {
    assert.equal(tmUserDailyShare(), 120);
    process.env.SHOWBOOK_MAX_USERS = '10';
    assert.equal(tmUserDailyShare(), 300);
    process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY = '7';
    assert.equal(tmUserDailyShare(), 7);
  });

  it('admits the share, refuses the next call, and leaves other users and system work alone', async () => {
    process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY = '5';
    const user = freshUser('tm');
    for (let i = 0; i < 5; i++) assert.equal(await asUser(user, takeTicketmasterCall), true);
    assert.equal(await asUser(user, takeTicketmasterCall), false);
    assert.equal(await asUser(freshUser('tm-other'), takeTicketmasterCall), true);
    assert.equal(await runAsSystem(takeTicketmasterCall), true);
    assert.equal(await runAsUser({ userId: user, exempt: true }, takeTicketmasterCall), true);
  });

  it('all users together stop at the pool, which leaves the cron reserve', async () => {
    assert.equal(tmUsersDailyPool(), 5000 - 2000);
    process.env.SHOWBOOK_TM_DAILY_QUOTA = '10';
    process.env.SHOWBOOK_TM_CRON_RESERVE = '4';
    process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY = '4';
    await _resetBudgetCountersForTests();
    const [first, second] = [freshUser('tm-pool-a'), freshUser('tm-pool-b')];
    for (let i = 0; i < 4; i++) assert.equal(await asUser(first, takeTicketmasterCall), true);
    // Refused on their own share, which takes nothing from the pool.
    assert.equal(await asUser(first, takeTicketmasterCall), false);
    for (let i = 0; i < 2; i++) assert.equal(await asUser(second, takeTicketmasterCall), true);
    // Under their own share, but the pool of 6 is used up.
    assert.equal(await asUser(second, takeTicketmasterCall), false);
    assert.equal(await runAsSystem(takeTicketmasterCall), true);
    assert.equal(await runAsUser({ userId: second, exempt: true }, takeTicketmasterCall), true);
  });
});

// The counter store errors on every operation: Postgres is down, the
// `mcpbg_*` functions are missing, a statement timed out. The library's
// default for that is to admit the call. A money limit has to refuse it.
describe('the meter fails closed', () => {
  const down = (): never => {
    throw new Error('counter store unavailable');
  };
  const throwingBackend: Backend = {
    consume: async () => down(),
    accumulate: async () => down(),
    release: async () => down(),
    peek: async () => down(),
    close: async () => undefined,
  };

  async function withBrokenStore<T>(fn: () => Promise<T>): Promise<T> {
    const restore = _setBudgetBackendForTests(throwingBackend);
    try {
      return await fn();
    } finally {
      restore();
    }
  }

  it('is reported as unusable to the health check', async () => {
    assert.equal(await countersUsable(), true);
    assert.equal(await withBrokenStore(() => countersUsable()), false);
  });

  it('refuses every paid call from a capped user, however many are tried', async () => {
    await withBrokenStore(async () => {
      const user = freshUser('store-down');
      let admitted = 0;
      for (let i = 0; i < 100; i++) {
        const refused = await refusedWith(() => asUser(user, () => reserveLlmSpend(VISION)));
        if (refused === null) admitted += 1;
        else assert.equal(refused, 'deployment');
      }
      assert.equal(admitted, 0);
      for (const sku of SKUS) {
        assert.equal(await refusedWith(() => asUser(user, () => chargePaidCall(sku))), 'deployment');
      }
    });
  });

  it('refuses system work too: a cron must not spend unmetered', async () => {
    await withBrokenStore(async () => {
      assert.equal(await refusedWith(() => runAsSystem(() => reserveLlmSpend(TEXT))), 'deployment');
      assert.equal(
        await refusedWith(() => runAsSystem(() => chargePaidCall('places.details'))),
        'deployment',
      );
    });
  });

  it('refuses with the daily-limit error shape, so callers degrade the way they do at a cap', async () => {
    await withBrokenStore(async () => {
      const user = freshUser('store-down-shape');
      await assert.rejects(
        () => asUser(user, () => chargePaidCall('places.autocomplete')),
        (err) => err instanceof DailyLimitError && err.code === 'TOO_MANY_REQUESTS',
      );
    });
  });

  it('refuses an exempt account too: the app-wide limits cannot be checked', async () => {
    await withBrokenStore(async () => {
      const owner = freshUser('store-down-exempt');
      await runAsUser({ userId: owner, exempt: true }, async () => {
        assert.equal(await refusedWith(() => chargePaidCall('places.details')), 'deployment');
        assert.equal(await refusedWith(() => reserveLlmSpend(TEXT)), 'deployment');
      });
    });
  });

  it('a store that recovers is used again', async () => {
    const user = freshUser('store-recovers');
    await withBrokenStore(async () => {
      assert.equal(await refusedWith(() => asUser(user, () => chargePaidCall('places.details'))), 'deployment');
    });
    await asUser(user, () => chargePaidCall('places.details'));
    assert.equal(
      Math.round((await userDailyUsage(user)).spentUsd * 1e6),
      skuPriceMicros('places.details'),
    );
  });

  it('a sub-cap that cannot be read refuses and gives the dollars back', async () => {
    // The dollar reservation succeeds, then the store fails on the sub-cap.
    const user = freshUser('subcap-down');
    const real = await import('../budget');
    const inner = real.budgetBackend();
    let consumes = 0;
    const flaky: Backend = {
      consume: async (...args) => {
        consumes += 1;
        if (consumes === 2) down();
        return inner.consume(...args);
      },
      accumulate: (...args) => inner.accumulate(...args),
      release: (...args) => inner.release(...args),
      peek: (...args) => inner.peek(...args),
      close: async () => undefined,
    };
    const restore = _setBudgetBackendForTests(flaky);
    try {
      assert.equal(await refusedWith(() => asUser(user, () => chargePaidCall('places.details'))), 'deployment');
    } finally {
      restore();
    }
    assert.equal((await userDailyUsage(user)).spentUsd, 0);
  });
});

describe('an LLM call whose cost cannot be known', () => {
  it('keepWorstCase leaves the whole reservation charged', async () => {
    const user = freshUser('keep-worst');
    const bounds = { maxInputTokens: 2_000, maxOutputTokens: 500 };
    const charge = await asUser(user, () => reserveLlmSpend(TEXT, bounds));
    await charge.keepWorstCase();
    // A later settle (or a second keep) changes nothing.
    await charge.settle(null);
    await charge.keepWorstCase();
    assert.equal(
      Math.round((await userDailyUsage(user)).spentUsd * 1e6),
      llmWorstCaseMicros(TEXT, bounds),
    );
  });

  it('a charge already settled is not re-opened by keepWorstCase', async () => {
    const user = freshUser('settled-then-keep');
    const charge = await asUser(user, () => reserveLlmSpend(TEXT));
    await charge.settle(null);
    await charge.keepWorstCase();
    assert.equal((await userDailyUsage(user)).spentUsd, 0);
  });
});
