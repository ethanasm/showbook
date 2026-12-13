/**
 * What `withLlmRetry` charges when a Groq call does not end in a priced
 * completion. The reservation is the model's worst case; the question in
 * each test is whether it is returned, settled, or kept.
 *
 * - Groq answered with an error: nothing was billed, the reservation is
 *   returned.
 * - The client stopped waiting (timeout, abort): Groq may have generated and
 *   billed the completion, so the whole reservation stays charged.
 * - A completion with no `usage` block: cannot be priced, so the whole
 *   reservation stays charged.
 * - 5xx and connection failures are retried under the one reservation.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';

import { _resetBudgetCountersForTests } from '../budget';
import { runAsUser } from '../cost-actor';
import { isLlmTimeout, LlmCallError, withLlmRetry } from '../llm-call';
import { llmWorstCaseMicros, userDailyUsage } from '../spend';

const MODEL = 'openai/gpt-oss-120b';
const BOUNDS = { maxInputTokens: 1_000, maxOutputTokens: 200 };
const WORST = llmWorstCaseMicros(MODEL, BOUNDS);
const schema = z.object({ ok: z.boolean() });

type Completion = {
  choices: Array<{ message: { content: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

const completion = (usage?: Completion['usage']): Completion => ({
  choices: [{ message: { content: '{"ok":true}' } }],
  ...(usage ? { usage } : {}),
});

function named(name: string, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(name), { name, ...extra });
}

let seq = 0;
async function call(run: () => Promise<Completion>, retries = 0) {
  seq += 1;
  const userId = `llm-metering-${seq}`;
  let result: unknown;
  let error: unknown;
  try {
    result = await runAsUser({ userId }, () =>
      withLlmRetry({
        name: 'test.call',
        model: MODEL,
        tracedInput: 'x',
        modelParameters: {},
        run,
        schema,
        retries,
        ...BOUNDS,
      }),
    );
  } catch (err) {
    error = err;
  }
  const spentMicros = Math.round((await userDailyUsage(userId)).spentUsd * 1e6);
  return { result, error, spentMicros };
}

beforeEach(async () => {
  await _resetBudgetCountersForTests();
});

describe('withLlmRetry metering', () => {
  it('settles a completion to its real token cost', async () => {
    const { result, spentMicros } = await call(async () =>
      completion({ prompt_tokens: 100, completion_tokens: 20 }),
    );
    assert.deepEqual(result, { ok: true });
    assert.ok(spentMicros > 0 && spentMicros < WORST);
  });

  it('charges the worst case for a completion with no usage block', async () => {
    const { result, spentMicros } = await call(async () => completion());
    assert.deepEqual(result, { ok: true });
    assert.equal(spentMicros, WORST);
  });

  it('charges nothing when Groq answers with a 4xx', async () => {
    let calls = 0;
    const { error, spentMicros } = await call(async () => {
      calls += 1;
      throw named('BadRequestError', { status: 400 });
    });
    assert.ok(error instanceof LlmCallError);
    assert.equal(calls, 1);
    assert.equal(spentMicros, 0);
  });

  it('keeps the whole reservation when the client timed out, and does not retry', async () => {
    for (const err of [
      named('APIConnectionTimeoutError'),
      named('TimeoutError'),
      named('AbortError'),
      Object.assign(new Error('wrapped'), { cause: named('TimeoutError') }),
    ]) {
      let calls = 0;
      const { error, spentMicros } = await call(async () => {
        calls += 1;
        throw err;
      }, 2);
      assert.ok(error instanceof LlmCallError);
      assert.equal(calls, 1, `${err.name} must not be retried`);
      assert.equal(spentMicros, WORST, `${err.name} must keep the reservation`);
    }
  });

  it('retries a 5xx under the same reservation and settles the attempt that answered', async () => {
    let calls = 0;
    const { result, spentMicros } = await call(async () => {
      calls += 1;
      if (calls < 3) throw named('InternalServerError', { status: 503 });
      return completion({ prompt_tokens: 100, completion_tokens: 20 });
    });
    assert.deepEqual(result, { ok: true });
    assert.equal(calls, 3);
    assert.ok(spentMicros > 0 && spentMicros < WORST);
  });

  it('retries a connection that never opened, then gives the reservation back', async () => {
    let calls = 0;
    const { error, spentMicros } = await call(async () => {
      calls += 1;
      throw named('APIConnectionError');
    });
    assert.ok(error instanceof LlmCallError);
    assert.equal(calls, 3); // the first attempt plus two retries
    assert.equal(spentMicros, 0);
  });

  it('a 429 is retried only as often as the caller asked', async () => {
    let calls = 0;
    const { error, spentMicros } = await call(async () => {
      calls += 1;
      throw named('RateLimitError', { status: 429, headers: { get: () => '0.001' } });
    }, 1);
    assert.ok(error instanceof LlmCallError);
    assert.equal(calls, 2);
    assert.equal(spentMicros, 0);
  });
});

describe('isLlmTimeout', () => {
  it('reads the error name, through a cause chain', () => {
    assert.equal(isLlmTimeout(named('APIConnectionTimeoutError')), true);
    assert.equal(isLlmTimeout({ cause: { cause: named('AbortError') } }), true);
    assert.equal(isLlmTimeout(named('APIConnectionError')), false);
    assert.equal(isLlmTimeout(null), false);
    assert.equal(isLlmTimeout('TimeoutError'), false);
  });

  it('does not loop on a self-referencing cause', () => {
    const err: { cause?: unknown } = {};
    err.cause = err;
    assert.equal(isLlmTimeout(err), false);
  });
});
