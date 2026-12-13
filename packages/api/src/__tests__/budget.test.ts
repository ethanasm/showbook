/**
 * Unit tests for the durable limit layer (`budget.ts`): the per-user call
 * quotas and the deployment-wide iTunes limit. The dollar meter that used to
 * live here (one all-users LLM budget) is now per user and covers every paid
 * API; it is tested in `spend.test.ts`.
 *
 * These run without DATABASE_URL, so the governor sits on the in-process
 * backend. The semantics under test are backend-independent, and the
 * Postgres backend itself is tested in the library against a real Postgres,
 * including under real concurrency.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';

import {
  enforceBulkScanQuota,
  enforceLLMCallQuota,
  GROQ_MODELS,
  isItunesLookupLimited,
} from '../budget';
import { runAsUser } from '../cost-actor';
import { isDailyLimitError } from '../daily-limit';

beforeEach(() => {
  delete process.env.SHOWBOOK_ITUNES_LOOKUPS_PER_MINUTE;
});

describe('GROQ_MODELS', () => {
  it('lists the two models the app calls, with a context window and a completion maximum each', () => {
    // The spend reservation for a call with no stated bounds is a full
    // context window in plus the model's maximum completion out, so a model
    // without these two numbers could not be reserved for.
    assert.deepEqual(Object.keys(GROQ_MODELS).sort(), ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']);
    for (const m of Object.values(GROQ_MODELS)) {
      assert.ok(m.inputPerMtok > 0 && m.outputPerMtok > 0);
      assert.ok(m.contextWindow > 0 && m.maxCompletion > 0);
    }
  });
});

describe('enforceLLMCallQuota', () => {
  it('admits `max` calls a day per user, then refuses with the daily-limit error', async () => {
    const user = `quota-${Math.random()}`;
    for (let i = 0; i < 3; i++) await enforceLLMCallQuota(user, 3);
    await assert.rejects(
      () => enforceLLMCallQuota(user, 3),
      (err) =>
        isDailyLimitError(err) &&
        err.limit === 'ai' &&
        err instanceof TRPCError &&
        err.code === 'TOO_MANY_REQUESTS' &&
        new Date(err.resetsAt) > new Date(),
    );
    // Per user: someone else still has their own allowance.
    await enforceLLMCallQuota(`${user}-other`, 3);
  });

  it('does not count or refuse an exempt account', async () => {
    const user = `quota-exempt-${Math.random()}`;
    await runAsUser({ userId: user, exempt: true }, async () => {
      for (let i = 0; i < 10; i++) await enforceLLMCallQuota(user, 2);
    });
    // Nothing was counted while exempt, so the full quota is still there.
    await enforceLLMCallQuota(user, 2);
    await enforceLLMCallQuota(user, 2);
    await assert.rejects(() => enforceLLMCallQuota(user, 2), isDailyLimitError);
  });

  it('the exemption belongs to the actor, not to whichever user id is passed', async () => {
    const victim = `quota-victim-${Math.random()}`;
    await runAsUser({ userId: 'someone-exempt', exempt: true }, async () => {
      await enforceLLMCallQuota(victim, 1);
      await assert.rejects(() => enforceLLMCallQuota(victim, 1), isDailyLimitError);
    });
  });
});

describe('enforceBulkScanQuota', () => {
  it('refuses the scan after `max` in the hour with a plain rate-limit error', async () => {
    const user = `scan-${Math.random()}`;
    await enforceBulkScanQuota(user, 2);
    await enforceBulkScanQuota(user, 2);
    await assert.rejects(
      () => enforceBulkScanQuota(user, 2),
      (err) =>
        err instanceof TRPCError && err.code === 'TOO_MANY_REQUESTS' && !isDailyLimitError(err),
    );
  });
});

describe('isItunesLookupLimited', () => {
  it('is deployment-wide: the cap is shared, not per user', async () => {
    // Apple throttles per IP, and this deployment is one IP. Drain the global
    // minute bucket and every caller — any user — is limited.
    process.env.SHOWBOOK_ITUNES_LOOKUPS_PER_MINUTE = '3';
    let limitedAt = -1;
    for (let i = 0; i < 5; i++) {
      if (await isItunesLookupLimited()) {
        limitedAt = i;
        break;
      }
    }
    assert.equal(limitedAt, 3, 'the 4th lookup in the minute must be shed');
    assert.equal(await isItunesLookupLimited(), true, 'and it stays shed');
  });
});
