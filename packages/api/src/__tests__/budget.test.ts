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

import type { Backend } from 'mcp-budget-governor';

import {
  _resetBudgetCountersForTests,
  _setBudgetBackendForTests,
  enforceBulkScanQuota,
  enforceLLMCallQuota,
  GROQ_MODELS,
  isItunesLookupLimited,
} from '../budget';
import { runAsSystem, runAsUser } from '../cost-actor';
import { isDailyLimitError } from '../daily-limit';
import {
  FESTIVAL_FILLS_PER_USER_PER_DAY,
  setlistfmCallsLeft,
  takeFestivalFill,
  takeSetlistFmCall,
  takeTicketmasterCall,
} from '../spend';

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

describe('with the counter store down', () => {
  const down = async (): Promise<never> => {
    throw new Error('connection refused');
  };
  const throwingBackend = new Proxy({} as Backend, { get: () => down });

  async function withStoreDown(fn: () => Promise<void>): Promise<void> {
    const restore = _setBudgetBackendForTests(throwingBackend);
    try {
      await fn();
    } finally {
      restore();
    }
  }

  it('the call quotas still refuse at their caps', async () => {
    await withStoreDown(async () => {
      const user = `down-${Math.random()}`;
      for (let i = 0; i < 3; i++) await enforceLLMCallQuota(user, 3);
      await assert.rejects(() => enforceLLMCallQuota(user, 3), isDailyLimitError);
      await enforceBulkScanQuota(user, 1);
      await assert.rejects(() => enforceBulkScanQuota(user, 1), TRPCError);
    });
  });

  it('the shared Ticketmaster and setlist.fm keys are still rationed', async () => {
    process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY = '2';
    process.env.SHOWBOOK_SETLISTFM_CALLS_PER_USER_PER_DAY = '2';
    try {
      await withStoreDown(() =>
        runAsUser({ userId: `down-${Math.random()}` }, async () => {
          for (const take of [takeTicketmasterCall, takeSetlistFmCall]) {
            assert.deepEqual([await take(), await take(), await take()], [true, true, false]);
          }
        }),
      );
    } finally {
      delete process.env.SHOWBOOK_TM_CALLS_PER_USER_PER_DAY;
      delete process.env.SHOWBOOK_SETLISTFM_CALLS_PER_USER_PER_DAY;
    }
  });
});

describe('takeSetlistFmCall', () => {
  const env = {
    SHOWBOOK_SETLISTFM_DAILY_QUOTA: '10',
    SHOWBOOK_SETLISTFM_CRON_RESERVE: '7',
    SHOWBOOK_SETLISTFM_CALLS_PER_USER_PER_DAY: '2',
  };

  it('caps festival fills when they are queued, before any call has been made', async () => {
    await _resetBudgetCountersForTests();
    try {
      const fill = () => runAsUser({ userId: 'fest-a' }, () => takeFestivalFill());
      // Several festivals opened together: no job has run, so the share is untouched.
      const taken = await Promise.all(Array.from({ length: 80 }, fill));
      assert.equal(taken.filter(Boolean).length, FESTIVAL_FILLS_PER_USER_PER_DAY);
      assert.equal(await runAsUser({ userId: 'fest-b' }, () => takeFestivalFill()), true);
      assert.equal(await runAsUser({ userId: 'fest-a', exempt: true }, () => takeFestivalFill()), true);
      assert.equal(await runAsSystem(() => takeFestivalFill()), true);
    } finally {
      await _resetBudgetCountersForTests();
    }
  });

  it('queues no festival fill the share can not cover', async () => {
    Object.assign(process.env, env); // two calls each, and a fill takes three
    await _resetBudgetCountersForTests();
    try {
      assert.equal(await runAsUser({ userId: 'fest-c' }, () => takeFestivalFill()), false);
    } finally {
      for (const k of Object.keys(env)) delete process.env[k];
      await _resetBudgetCountersForTests();
    }
  });

  it('caps one user, then all users together, and never the crons or an exempt account', async () => {
    Object.assign(process.env, env);
    await _resetBudgetCountersForTests();
    try {
      const as = (id: string) => runAsUser({ userId: id }, () => takeSetlistFmCall());
      const left = (id: string) => runAsUser({ userId: id }, () => setlistfmCallsLeft());
      assert.equal(await left('sf-a'), 2);
      assert.deepEqual([await as('sf-a'), await as('sf-a'), await as('sf-a')], [true, true, false]);
      assert.equal(await left('sf-a'), 0);
      assert.equal(await runAsSystem(() => setlistfmCallsLeft()), Infinity);
      // 10 a day less 7 for the crons leaves 3 for users; one is left.
      assert.deepEqual([await as('sf-b'), await as('sf-b')], [true, false]);
      assert.equal(await runAsSystem(() => takeSetlistFmCall()), true);
      assert.equal(await runAsUser({ userId: 'sf-a', exempt: true }, () => takeSetlistFmCall()), true);
    } finally {
      for (const k of Object.keys(env)) delete process.env[k];
      await _resetBudgetCountersForTests();
    }
  });
});
