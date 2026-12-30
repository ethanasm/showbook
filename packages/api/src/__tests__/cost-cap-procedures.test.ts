/**
 * The per-user daily cap, proved from the outside.
 *
 * `spend.test.ts` proves the meter's arithmetic. This file proves the wiring:
 * it drives the real tRPC procedures (auth middleware, enrichment router, the
 * Places client, the Groq wrapper) with only the two providers stubbed, and
 * adds up what a user cost from what actually reached those stubs: every
 * Google request at list price, every Groq completion at its reported token
 * usage. The meter is not consulted to compute that bill, only compared
 * against it afterwards.
 *
 * The in-process burst limiter is stubbed out so the only thing that can stop
 * a call is the daily cap under test.
 */

import { describe, it, before, beforeEach, after, mock } from 'node:test';
import assert from 'node:assert/strict';

mock.module('../rate-limit.js', {
  namedExports: {
    enforceRateLimit: () => undefined,
    isRateLimited: () => false,
  },
});

type Api = {
  enrichmentRouter: typeof import('../routers/enrichment').enrichmentRouter;
  makeFakeDb: typeof import('./_fake-db').makeFakeDb;
  fakeCtx: typeof import('./_fake-db').fakeCtx;
  groqTest: typeof import('../groq').__test;
  isDailyLimitError: typeof import('../daily-limit').isDailyLimitError;
  userDailyUsage: typeof import('../spend').userDailyUsage;
  resetGeocodeRouter: typeof import('../geocode').resetGeocodeRouter;
};
let api: Api;

before(async () => {
  const [{ enrichmentRouter }, fake, groq, limit, spend, geocode] = await Promise.all([
    import('../routers/enrichment'),
    import('./_fake-db'),
    import('../groq'),
    import('../daily-limit'),
    import('../spend'),
    import('../geocode'),
  ]);
  api = {
    enrichmentRouter,
    makeFakeDb: fake.makeFakeDb,
    fakeCtx: fake.fakeCtx,
    groqTest: groq.__test,
    isDailyLimitError: limit.isDailyLimitError,
    userDailyUsage: spend.userDailyUsage,
    resetGeocodeRouter: geocode.resetGeocodeRouter,
  };
});

// List prices, restated here on purpose rather than imported from spend.ts:
// the bill below must not depend on the table it is checking.
const USD_PER_AUTOCOMPLETE = 2.83 / 1000;
const USD_PER_DETAILS = 5 / 1000;
const GROQ_USD_PER_MTOK: Record<string, [number, number]> = {
  'openai/gpt-oss-120b': [0.33, 0.71],
  'qwen/qwen3.8-27b': [0.8, 4.0],
};

/** What the stubbed providers saw. */
const seen = {
  autocomplete: 0,
  details: 0,
  nominatim: 0,
  groqUsd: 0,
  groqCalls: 0,
};

function providerBillUsd(): number {
  return seen.autocomplete * USD_PER_AUTOCOMPLETE + seen.details * USD_PER_DETAILS + seen.groqUsd;
}

function resetSeen(): void {
  seen.autocomplete = 0;
  seen.details = 0;
  seen.nominatim = 0;
  seen.groqUsd = 0;
  seen.groqCalls = 0;
}

const ORIGINAL_FETCH = globalThis.fetch;
const ENV_KEYS = [
  'GOOGLE_PLACES_API_KEY',
  'GROQ_API_KEY',
  'SHOWBOOK_LLM_CALLS_PER_DAY',
  'SHOWBOOK_COST_EXEMPT_EMAILS',
  'SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY',
  'SHOWBOOK_PLACES_DETAILS_PER_DAY',
  'SHOWBOOK_PLACES_PHOTOS_PER_DAY',
  'SHOWBOOK_USER_DAILY_BUDGET_USD',
  'GROQ_DAILY_USD_LIMIT',
  'GOOGLE_PLACES_DAILY_USD_LIMIT',
] as const;
const savedEnv = new Map<string, string | undefined>();

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  for (const k of ENV_KEYS) {
    if (!savedEnv.has(k)) savedEnv.set(k, process.env[k]);
    delete process.env[k];
  }
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';
  process.env.GROQ_API_KEY = 'test-key';
  // The call-count quota is a separate limit with its own tests; lift it so
  // the dollar cap is the only thing in play.
  process.env.SHOWBOOK_LLM_CALLS_PER_DAY = '1000000';
  // So are the whole app's Groq and Places limits (`spend.test.ts`).
  process.env.GOOGLE_PLACES_DAILY_USD_LIMIT = '1000000';
  process.env.GROQ_DAILY_USD_LIMIT = '1000000';
  resetSeen();
  api.resetGeocodeRouter();

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('places:autocomplete')) {
      seen.autocomplete++;
      return json({
        suggestions: [
          {
            placePrediction: {
              placeId: `place-${seen.autocomplete}`,
              structuredFormat: { mainText: { text: 'A Venue' }, secondaryText: { text: 'A City' } },
            },
          },
        ],
      });
    }
    if (url.includes('places.googleapis.com/v1/places/')) {
      seen.details++;
      return json({
        location: { latitude: 40.7, longitude: -74 },
        addressComponents: [{ types: ['locality'], longText: 'A City' }],
      });
    }
    if (url.includes('nominatim')) {
      seen.nominatim++;
      return json([{ lat: '40.7', lon: '-74.0' }]);
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as typeof globalThis.fetch;

  // Groq reports the most the request allows: every completion runs to its
  // `max_completion_tokens`, and the prompt is counted generously. The bill
  // uses exactly the usage the "provider" reported.
  api.groqTest.setClient({
    chat: {
      completions: {
        create: async (req: { model: string; max_completion_tokens?: number }) => {
          const [inRate, outRate] = GROQ_USD_PER_MTOK[req.model] ?? [0, 0];
          const promptTokens = req.model.startsWith('qwen') ? 6_000 : 900;
          const completionTokens = req.max_completion_tokens ?? 0;
          seen.groqCalls++;
          seen.groqUsd += (promptTokens * inRate + completionTokens * outRate) / 1_000_000;
          const content = req.model.startsWith('qwen')
            ? JSON.stringify({ cast: [] })
            : JSON.stringify({
                headliner: 'Someone',
                venue_hint: null,
                date_hint: null,
                seat_hint: null,
                kind_hint: null,
              });
          return {
            choices: [{ message: { content } }],
            usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
          };
        },
      },
    },
  });
});

after(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  api.groqTest.setClient(null);
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** The user's yes to AI, read before each AI call (`ai-consent.ts`). */
const AGREED = [{ ai: new Date(), gmail: new Date() }];

function callerFor(userId: string, email: string | null = null, selects: unknown[][] = []) {
  return api.enrichmentRouter.createCaller(
    api.fakeCtx(api.makeFakeDb({ authUserId: userId, authEmail: email, selectResults: selects }), userId) as never,
  );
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

// Tiny valid-looking PNG payload; the stub never decodes it.
const IMAGE_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk';

type Action = 'searchPlaces' | 'placeDetails' | 'geocodeVenue' | 'parseChat' | 'extractCast';
const ACTIONS: Action[] = ['searchPlaces', 'placeDetails', 'geocodeVenue', 'parseChat', 'extractCast'];

/**
 * One user-facing call. Returns true when a paid provider request went out.
 * A daily-limit refusal is the expected way to be stopped; anything else is
 * a test failure.
 */
async function act(userId: string, email: string | null, action: Action, n: number): Promise<boolean> {
  const before = seen.autocomplete + seen.details + seen.groqCalls;
  try {
    switch (action) {
      case 'searchPlaces':
        await callerFor(userId, email).searchPlaces({ query: `venue ${n}` });
        break;
      case 'placeDetails':
        // The stored-venue lookup misses, so the paid details call is needed.
        await callerFor(userId, email, [[]]).placeDetails({ placeId: `p-${n}` });
        break;
      case 'geocodeVenue':
        // Never throws at the cap: it degrades to Nominatim, which is free.
        api.resetGeocodeRouter();
        await callerFor(userId, email, [[]]).geocodeVenue({ venueName: `Hall ${n}`, city: 'Town' });
        break;
      case 'parseChat':
        await callerFor(userId, email, [AGREED]).parseChat({ freeText: `saw someone at a hall, number ${n}` });
        break;
      case 'extractCast':
        await callerFor(userId, email, [AGREED]).extractCast({ imageBase64: IMAGE_B64 });
        break;
    }
  } catch (err) {
    if (!api.isDailyLimitError(err)) throw err;
  }
  return seen.autocomplete + seen.details + seen.groqCalls > before;
}

/** Hammer every paid procedure in a random order until none gets through. */
async function spendUntilNothingGetsThrough(userId: string, seed: number): Promise<void> {
  const rand = mulberry32(seed);
  let n = 0;
  let quietStreak = 0;
  // Random phase, then keep going until a full pass over every action in a
  // row produced no paid request.
  while (quietStreak < ACTIONS.length) {
    if (++n > 50_000) throw new Error('spend loop did not terminate');
    const action =
      quietStreak > 0 ? ACTIONS[(quietStreak - 1) % ACTIONS.length]! : ACTIONS[Math.floor(rand() * ACTIONS.length)]!;
    const paid = await act(userId, null, action, n);
    if (paid) quietStreak = 0;
    else quietStreak = quietStreak === 0 ? 1 : quietStreak + 1;
  }
  // One more full pass, in order, to be sure the door is shut for all five.
  for (const action of ACTIONS) {
    assert.equal(await act(userId, null, action, ++n), false, `${action} still reached a paid provider`);
  }
}

describe('a user cannot cost more than $0.50 a day through the API', () => {
  for (const seed of [11, 12, 13]) {
    it(`random mix of Places and LLM procedures, sub-caps lifted, seed ${seed}`, async () => {
      // Lift the Places sub-caps so Places can take as much of the $0.50 as the
      // mix gives it; the dollar cap alone has to hold.
      process.env.SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY = '1000000';
      process.env.SHOWBOOK_PLACES_DETAILS_PER_DAY = '1000000';
      const userId = `cap-mix-${seed}-${Math.random()}`;

      await spendUntilNothingGetsThrough(userId, seed);

      const bill = providerBillUsd();
      assert.ok(bill <= 0.5 + 1e-9, `providers were owed $${bill.toFixed(6)}, over the $0.50 cap`);
      // The cap was the thing that stopped the user, not an early failure.
      assert.ok(bill > 0.3, `only $${bill.toFixed(6)} was spent before everything stopped`);
      assert.ok(seen.autocomplete > 0 && seen.details > 0 && seen.groqCalls > 0);

      // The meter agrees with the independent bill to within rounding (each
      // charge is rounded to a whole millionth of a dollar).
      const usage = await api.userDailyUsage(userId);
      assert.ok(usage.spentUsd <= 0.5);
      assert.ok(Math.abs(usage.spentUsd - bill) < 0.001, `meter $${usage.spentUsd} vs bill $${bill}`);
    });
  }

  it('default sub-caps: Places stops at 100 autocomplete and 20 details, under the $0.50 cap', async () => {
    const userId = `cap-default-${Math.random()}`;
    await spendUntilNothingGetsThrough(userId, 21);

    // geocodeVenue spends one of each per call, so the two sub-caps bind
    // together; neither may be exceeded.
    assert.ok(seen.autocomplete <= 100, `${seen.autocomplete} autocomplete requests`);
    assert.ok(seen.details <= 20, `${seen.details} details calls`);
    assert.equal(seen.details, 20);
    const placesUsd = seen.autocomplete * USD_PER_AUTOCOMPLETE + seen.details * USD_PER_DETAILS;
    assert.ok(placesUsd <= 0.383 + 1e-9, `Places cost $${placesUsd}`);

    const bill = providerBillUsd();
    assert.ok(bill <= 0.5 + 1e-9, `providers were owed $${bill.toFixed(6)}`);
    // A user at the cap still gets coordinates, from the free geocoder.
    assert.ok(seen.nominatim > 0);
  });

  it('a lower cap from the env is honoured', async () => {
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = '0.25';
    const userId = `cap-low-${Math.random()}`;
    await spendUntilNothingGetsThrough(userId, 31);
    assert.ok(providerBillUsd() <= 0.25 + 1e-9, `providers were owed $${providerBillUsd()}`);
  });

  it('one user at the cap does not stop another: their caps are their own', async () => {
    const first = `cap-a-${Math.random()}`;
    await spendUntilNothingGetsThrough(first, 41);
    const second = `cap-b-${Math.random()}`;
    assert.equal(await act(second, null, 'parseChat', 1), true);
    assert.equal(await act(second, null, 'searchPlaces', 2), true);
    assert.equal(await act(second, null, 'placeDetails', 3), true);
  });
});

describe('the exempt list', () => {
  it('an address on SHOWBOOK_COST_EXEMPT_EMAILS is never refused; everyone else still is', async () => {
    process.env.SHOWBOOK_COST_EXEMPT_EMAILS = ' Owner@Example.com , second@example.com';
    const owner = `exempt-owner-${Math.random()}`;

    // Well past $0.50 and past every Places sub-cap.
    let n = 0;
    for (let i = 0; i < 60; i++) {
      assert.equal(await act(owner, 'owner@example.com', 'extractCast', ++n), true);
    }
    for (let i = 0; i < 130; i++) {
      assert.equal(await act(owner, 'owner@example.com', 'searchPlaces', ++n), true);
    }
    for (let i = 0; i < 30; i++) {
      assert.equal(await act(owner, 'owner@example.com', 'placeDetails', ++n), true);
    }
    assert.ok(providerBillUsd() > 2.5, `exempt spend was only $${providerBillUsd()}`);
    // Still metered, so the operator can see their own usage.
    const usage = await api.userDailyUsage(owner);
    assert.ok(usage.spentUsd > 2.5);

    // The exemption is the address, not the deployment: a user who is not on
    // the list is capped as usual while the list is set.
    resetSeen();
    const other = `exempt-other-${Math.random()}`;
    await spendUntilNothingGetsThrough(other, 51);
    assert.ok(providerBillUsd() <= 2.0 + 1e-9);
  });

  it('an unset list exempts no one, whatever the email', async () => {
    const userId = `exempt-none-${Math.random()}`;
    let refused = false;
    for (let i = 0; i < 200 && !refused; i++) {
      refused = !(await act(userId, 'owner@example.com', 'extractCast', i));
    }
    assert.equal(refused, true);
    assert.ok(providerBillUsd() <= 2.0 + 1e-9);
  });
});
