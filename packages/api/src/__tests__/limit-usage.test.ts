/**
 * Provider-limit usage lines (`limit.usage` / `limit.warning`). Runs on the
 * in-process counter backend; the field names are shared with Vacation Price
 * Tracker, so they are asserted literally.
 */
import { describe, it, before, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';

type Payload = Record<string, unknown> & { event?: string };
const LOGS: Array<{ level: string; payload: Payload }> = [];
const push = (level: string) => (payload: Payload) => LOGS.push({ level, payload });

mock.module('@showbook/observability', {
  namedExports: {
    child: () => ({
      info: push('info'),
      warn: push('warn'),
      error: push('error'),
      debug: () => undefined,
    }),
  },
});

let usage: typeof import('../limit-usage');
let budget: typeof import('../budget');
let spend: typeof import('../spend');
let actor: typeof import('../cost-actor');

const NOW = new Date('2026-12-29T15:00:00Z');
const events = (event: string) => LOGS.filter((l) => l.payload.event === event).map((l) => l.payload);

before(async () => {
  usage = await import('../limit-usage');
  budget = await import('../budget');
  spend = await import('../spend');
  actor = await import('../cost-actor');
});

beforeEach(async () => {
  await budget._resetBudgetCountersForTests();
  usage._resetGroqStepsForTests();
  LOGS.length = 0;
});

afterEach(() => {
  delete process.env.SHOWBOOK_SETLISTFM_DAILY_QUOTA;
  delete process.env.GROQ_MONTHLY_USD_LIMIT;
  delete process.env.GROQ_DAILY_USD_LIMIT;
  delete process.env.GOOGLE_PLACES_DAILY_USD_LIMIT;
  mock.restoreAll();
});

describe('recordLimitUse', () => {
  it('logs the first use, each 10% step and one warning at 80%', async () => {
    process.env.SHOWBOOK_SETLISTFM_DAILY_QUOTA = '50';
    for (let i = 0; i < 50; i++) await usage.recordLimitUse('setlistfm_requests', 1, NOW);

    assert.deepEqual(
      events('limit.usage').map((p) => p.used),
      [1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50],
    );
    assert.deepEqual(events('limit.usage')[1], {
      event: 'limit.usage',
      limit: 'setlistfm_requests',
      used: 5,
      cap: 50,
      pct: 10,
      window: 'day',
      period: '2026-12-29',
      scope: 'app',
    });
    const warnings = events('limit.warning');
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0]!.used, 40);
    assert.equal(warnings[0]!.threshold, 80);
  });

  it('warns when one large amount jumps past 80%', async () => {
    await usage.recordLimitUse('resend_emails_day', 95, NOW);
    assert.equal(events('limit.usage').length, 1);
    assert.equal(events('limit.warning').length, 1);
  });

  it('starts over in a new period', async () => {
    await usage.recordLimitUse('resend_emails_day', 90, NOW);
    await usage.recordLimitUse('resend_emails_day', 1, new Date('2026-12-30T00:00:01Z'));
    assert.deepEqual(
      events('limit.usage').map((p) => [p.period, p.used]),
      [['2026-12-29', 90], ['2026-12-30', 1]],
    );
  });

  it('counts dollars by month', async () => {
    process.env.GROQ_MONTHLY_USD_LIMIT = '2';
    await usage.recordLimitUse('groq_spend_usd', 0.5, NOW);
    await usage.recordLimitUse('groq_spend_usd', 0.75, new Date('2026-12-30T00:00:00Z'));
    const last = events('limit.usage').at(-1)!;
    assert.equal(last.used, 1.25);
    assert.equal(last.pct, 62.5);
    assert.equal(last.period, '2026-12');
    assert.equal(last.window, 'month');
  });

  it('never throws when the counter store is down', async () => {
    const down = async (): Promise<never> => {
      throw new Error('store down');
    };
    const restore = budget._setBudgetBackendForTests({
      consume: down,
      accumulate: down,
      release: down,
      peek: down,
      close: async () => undefined,
    });
    try {
      await usage.recordLimitUse('setlistfm_requests', 1, NOW);
      await usage.logDailyLimitUsage(NOW);
    } finally {
      restore();
    }
    assert.equal(events('limit.usage').length, 0);
    assert.ok(events('limit.usage_failed').length > 0);
  });
});

describe('a counter store that answers late', () => {
  // The count lands even though the caller stopped waiting, so the step and
  // the warning it crossed must still be logged.
  const late = (): (() => void) => {
    const real = budget.budgetBackend();
    const slow = <T>(work: Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        setTimeout(() => work.then(resolve, reject), 2_300);
      });
    return budget._setBudgetBackendForTests({
      consume: (...args) => slow(real.consume(...args)),
      accumulate: (...args) => slow(real.accumulate(...args)),
      release: (...args) => real.release(...args),
      peek: (...args) => real.peek(...args),
      close: async () => undefined,
    });
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 600));

  it('still warns for the count that crossed 80%', async () => {
    await usage.recordLimitUse('resend_emails_day', 79, NOW);
    const restore = late();
    try {
      await usage.recordLimitUse('resend_emails_day', 1, NOW);
      assert.equal(events('limit.usage_failed').length, 1);
      await settle();
    } finally {
      restore();
    }
    assert.equal(events('limit.warning').length, 1);
    assert.equal(events('limit.warning')[0]!.used, 80);
  });

  it('still warns for Groq requests', async () => {
    const restore = late();
    try {
      await usage.noteGroqRequestUsage(
        'some-model',
        new Headers({
          'x-ratelimit-limit-requests': '100',
          'x-ratelimit-remaining-requests': '10',
        }),
        NOW,
      );
      await settle();
    } finally {
      restore();
    }
    assert.equal(events('limit.warning').length, 1);
  });
});

describe('a counter store that never answers', () => {
  it('gives up after two seconds', async () => {
    const hang = () => new Promise<never>(() => undefined);
    const restore = budget._setBudgetBackendForTests({
      consume: hang,
      accumulate: hang,
      release: hang,
      peek: hang,
      close: async () => undefined,
    });
    const startedAt = Date.now();
    try {
      await usage.recordLimitUse('setlistfm_requests', 1, NOW);
    } finally {
      restore();
    }
    assert.ok(Date.now() - startedAt < 4_000);
    assert.equal(events('limit.usage_failed').length, 1);
  });
});

describe('logDailyLimitUsage', () => {
  it('reports yesterday as final and an open month as not final, zeros included', async () => {
    await usage.recordEmailsSent(3);
    LOGS.length = 0;
    await usage.recordLimitUse('setlistfm_requests', 7, new Date('2026-12-28T10:00:00Z'));
    LOGS.length = 0;
    await usage.logDailyLimitUsage(NOW);
    const lines = new Map(events('limit.usage').map((p) => [p.limit, p]));
    assert.deepEqual([...lines.keys()].sort(), Object.keys(usage.COUNTED_LIMITS).sort());
    assert.equal(lines.get('setlistfm_requests')!.used, 7);
    assert.equal(lines.get('setlistfm_requests')!.period, '2026-12-28');
    assert.equal(lines.get('setlistfm_requests')!.final, true);
    assert.equal(lines.get('groq_spend_usd')!.used, 0);
    assert.equal(lines.get('groq_spend_usd')!.final, false);
  });

  it('closes the month on the first of the next one', async () => {
    await usage.recordLimitUse('resend_emails_month', 12, NOW);
    LOGS.length = 0;
    await usage.logDailyLimitUsage(new Date('2027-01-01T12:00:00Z'));
    const line = events('limit.usage').find((p) => p.limit === 'resend_emails_month')!;
    assert.deepEqual([line.period, line.used, line.final], ['2026-12', 12, true]);
  });
});

describe('Groq request headers', () => {
  const MODEL = 'openai/gpt-oss-120b';
  const headers = (limit: number, remaining: number) =>
    new Headers({
      'x-ratelimit-limit-requests': String(limit),
      'x-ratelimit-remaining-requests': String(remaining),
    });

  it('logs each new step per model and warns once a day, even after a restart', async () => {
    await usage.noteGroqRequestUsage(MODEL, headers(100, 99), NOW);
    await usage.noteGroqRequestUsage(MODEL, headers(100, 98), NOW);
    await usage.noteGroqRequestUsage('qwen/qwen3.8-27b', headers(100, 99), NOW);
    await usage.noteGroqRequestUsage(MODEL, headers(100, 15), NOW);
    usage._resetGroqStepsForTests();
    await usage.noteGroqRequestUsage(MODEL, headers(100, 14), NOW);

    assert.deepEqual(
      events('limit.usage').map((p) => [p.model, p.used]),
      [[MODEL, 1], ['qwen/qwen3.8-27b', 1], [MODEL, 85], [MODEL, 86]],
    );
    assert.equal(events('limit.usage')[0]!.scope, 'account');
    assert.equal(events('limit.warning').length, 1);
  });

  it('ignores a response without the headers', async () => {
    await usage.noteGroqRequestUsage(MODEL, new Headers(), NOW);
    assert.equal(LOGS.length, 0);
  });

  it('is fed by the real SDK client, on a completion and on a 429', async () => {
    const { createGroqClient } = await import('../groq-client');
    const replies = [
      new Response(JSON.stringify({ choices: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json', ...Object.fromEntries(headers(100, 70)) },
      }),
      new Response('{}', { status: 429, headers: headers(100, 0) }),
    ];
    mock.method(globalThis, 'fetch', async () => replies.shift()!);
    const client = createGroqClient('test');
    const send = () =>
      client.chat.completions.create({ model: MODEL, messages: [{ role: 'user', content: 'hi' }] });
    await send();
    await assert.rejects(send);
    assert.deepEqual(
      events('limit.usage').map((p) => [p.model, p.used]),
      [[MODEL, 30], [MODEL, 100]],
    );
  });
});

describe('spend.paid_call', () => {
  const MODEL = 'openai/gpt-oss-120b';

  it('logs a Places call at list price', async () => {
    await actor.runAsUser({ userId: 'paid-1' }, () => spend.chargePaidCall('places.details'));
    assert.deepEqual(events('spend.paid_call'), [
      {
        event: 'spend.paid_call',
        api: 'places.details',
        userId: 'paid-1',
        actor: 'user',
        cost_micros: 5000,
        reserved_micros: 5000,
        exempt: false,
        plan: 'free',
      },
    ]);
  });

  it('logs a Groq call at its real cost and counts it toward the day and the month, exempt or not', async () => {
    for (const exempt of [false, true]) {
      LOGS.length = 0;
      await budget._resetBudgetCountersForTests();
      const charge = await actor.runAsUser({ userId: `paid-llm-${exempt}`, exempt }, () =>
        spend.reserveLlmSpend(MODEL, { maxInputTokens: 1000, maxOutputTokens: 1000 }),
      );
      await charge.settle({ promptTokens: 1000, completionTokens: 100 });
      await charge.settle({ promptTokens: 1000, completionTokens: 100 });
      const calls = events('spend.paid_call');
      assert.equal(calls.length, 1);
      assert.equal(calls[0]!.cost_micros, 401);
      assert.equal(calls[0]!.exempt, exempt);
      assert.deepEqual(
        events('limit.usage').map((p) => [p.limit, p.used, p.cap, p.window]),
        [
          ['groq_spend_usd_day', 0.000401, 1, 'day'],
          ['groq_spend_usd', 0.000401, 50, 'month'],
        ],
      );
    }
  });

  it("warns once when the app's Groq spend passes 80% of the day's limit", async () => {
    process.env.GROQ_DAILY_USD_LIMIT = '0.002';
    for (let i = 0; i < 4; i++) {
      // $0.000401 each: 80% of $0.002 is crossed by the fourth.
      assert.equal(events('limit.warning').length, 0);
      const charge = await actor.runAsUser({ userId: `warn-${i}` }, () =>
        spend.reserveLlmSpend(MODEL, { maxInputTokens: 1000, maxOutputTokens: 100 }),
      );
      await charge.settle({ promptTokens: 1000, completionTokens: 100 });
    }
    const [warning, ...rest] = events('limit.warning');
    assert.equal(rest.length, 0);
    assert.equal(warning!.limit, 'groq_spend_usd_day');
    assert.equal(warning!.cap, 0.002);
    assert.equal(warning!.scope, 'app');
  });

  it("warns once when the app's Google Places spend passes 80% of the day's limit", async () => {
    process.env.GOOGLE_PLACES_DAILY_USD_LIMIT = '0.025';
    for (let i = 0; i < 5; i++) {
      // $0.005 each: 80% of $0.025 is reached by the fourth.
      assert.equal(events('limit.warning').length, i < 4 ? 0 : 1);
      await actor.runAsUser({ userId: `places-warn-${i}`, exempt: i % 2 === 0 }, () =>
        spend.chargePaidCall('places.details'),
      );
    }
    const [warning, ...rest] = events('limit.warning');
    assert.equal(rest.length, 0);
    assert.equal(warning!.limit, 'places_spend_usd_day');
    assert.equal(warning!.cap, 0.025);
    // The refusal past it is a warn once, for everyone.
    for (const userId of ['places-over-1', 'places-over-2']) {
      await assert.rejects(actor.runAsUser({ userId }, () => spend.chargePaidCall('places.details')));
    }
    assert.deepEqual(
      events('spend.rejected').map((e) => [e.limit, e.scope]),
      [['places', 'app'], ['places', 'app']],
    );
  });

  it('logs the worst case when it is kept, and nothing when nothing was billed', async () => {
    const reserve = () =>
      actor.runAsSystem(() =>
        spend.reserveLlmSpend(MODEL, { maxInputTokens: 1000, maxOutputTokens: 1000 }),
      );
    await (await reserve()).settle(null);
    assert.equal(events('spend.paid_call').length, 0);
    await (await reserve()).keepWorstCase();
    const [call] = events('spend.paid_call');
    assert.equal(call!.cost_micros, call!.reserved_micros);
    assert.equal(call!.actor, 'system');
    assert.equal(call!.userId, null);
  });
});
