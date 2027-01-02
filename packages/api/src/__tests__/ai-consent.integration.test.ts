/**
 * Nothing a user types, uploads or saves reaches the AI service before they
 * agree (`ai-consent.ts`), against a real database and the real router.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/ai-consent.integration.test.ts
 */

import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { AI_CONSENT_REQUIRED_MESSAGE } from '@showbook/shared';
import { __test as groqTest } from '../groq';
import { callerFor, cleanupByPrefix, createTestShow, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'a1c05e47';
const USER = `${PREFIX}-user`;
const VENUE = fakeUuid(PREFIX, 'venue');
const SHOW = fakeUuid(PREFIX, 'show');
const IMAGE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk';
// "%PDF-1.4" and nothing readable: only the refusal is under test.
const PDF = Buffer.from('%PDF-1.4').toString('base64');

// Fits both calls that get an answer here: parseChat and the confirmation.
const ANSWER = JSON.stringify({
  headliner: 'Radiohead',
  venue_hint: null,
  date_hint: null,
  seat_hint: null,
  kind_hint: null,
  message: 'Saved by AI.',
});

type Caller = ReturnType<typeof callerFor>;

const AI_CALLS: Record<string, (c: Caller) => Promise<unknown>> = {
  parseChat: (c) => c.enrichment.parseChat({ freeText: 'Radiohead at MSG' }),
  extractCast: (c) => c.enrichment.extractCast({ imageBase64: IMAGE }),
  readFlyer: (c) => c.enrichment.readFlyer({ imageBase64: IMAGE }),
  extractFestivalLineup: (c) =>
    c.enrichment.extractFestivalLineup({ imageBase64: IMAGE }),
  extractFromPdf: (c) => c.enrichment.extractFromPdf({ fileBase64: PDF }),
};

const GMAIL_CALLS: Record<string, (c: Caller) => Promise<unknown>> = {
  scanGmailForShow: (c) =>
    c.enrichment.scanGmailForShow({ accessToken: 'tok', headliner: 'Radiohead' }),
  bulkScanGmail: (c) => c.enrichment.bulkScanGmail({ accessToken: 'tok' }),
};

function refused(err: unknown): boolean {
  return (
    err instanceof TRPCError &&
    err.code === 'PRECONDITION_FAILED' &&
    err.message === AI_CONSENT_REQUIRED_MESSAGE
  );
}

describe('AI consent', () => {
  let groqCalls = 0;
  const realFetch = globalThis.fetch;
  const savedKey = process.env.GROQ_API_KEY;
  const savedLimit = process.env.GROQ_DAILY_USD_LIMIT;

  before(async () => {
    await cleanupByPrefix(PREFIX);
    await createTestUser(USER);
    await createTestVenue({ id: VENUE, name: 'Test Hall', city: 'New York' });
    await createTestShow({ id: SHOW, userId: USER, venueId: VENUE });
    process.env.GROQ_API_KEY = 'test-key';
    // The app-wide counter is shared with every other test on this database.
    process.env.GROQ_DAILY_USD_LIMIT = '1000000';
    // Nothing here may reach Google or Groq.
    globalThis.fetch = (async () => {
      throw new Error('no network in this test');
    }) as typeof fetch;
    groqTest.setClient({
      chat: {
        completions: {
          create: async () => {
            groqCalls += 1;
            return {
              choices: [{ message: { content: ANSWER } }],
              usage: { prompt_tokens: 1, completion_tokens: 1 },
            };
          },
        },
      },
    } as never);
  });
  beforeEach(() => {
    groqCalls = 0;
  });
  after(async () => {
    groqTest.setClient(null);
    globalThis.fetch = realFetch;
    if (savedKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = savedKey;
    if (savedLimit === undefined) delete process.env.GROQ_DAILY_USD_LIMIT;
    else process.env.GROQ_DAILY_USD_LIMIT = savedLimit;
    await cleanupByPrefix(PREFIX);
  });

  const recap = (c: Caller) => c.enrichment.summarizeShowSaved({ showId: SHOW });

  for (const [name, call] of Object.entries({ ...AI_CALLS, ...GMAIL_CALLS })) {
    it(`${name} is refused before the user has agreed`, async () => {
      await assert.rejects(call(callerFor(USER)), refused);
      assert.equal(groqCalls, 0);
    });
  }

  it('a saved show still gets a confirmation, without AI', async () => {
    const out = await recap(callerFor(USER));
    assert.ok(out.message);
    assert.equal(out.message, out.fallback);
    assert.equal(groqCalls, 0);
  });

  it('a yes opens the AI calls, but not Gmail', async () => {
    const prefs = await callerFor(USER).preferences.setAiConsent({ accepted: true });
    assert.ok(prefs?.acceptedAiAt instanceof Date);
    await callerFor(USER).enrichment.parseChat({ freeText: 'Radiohead at MSG' });
    assert.equal(groqCalls, 1);
    assert.equal((await recap(callerFor(USER))).message, 'Saved by AI.');
    assert.equal(groqCalls, 2);
    for (const call of Object.values(GMAIL_CALLS)) await assert.rejects(call(callerFor(USER)), refused);
  });

  it('turning it off closes them again', async () => {
    await callerFor(USER).preferences.setAiConsent({ accepted: false });
    const { preferences } = await callerFor(USER).preferences.get();
    assert.equal(preferences?.acceptedAiAt, null);
    for (const call of Object.values(AI_CALLS)) await assert.rejects(call(callerFor(USER)), refused);
    assert.equal(groqCalls, 0);
  });

  it('the Gmail answer opens Gmail only', async () => {
    await callerFor(USER).preferences.acceptGmailScan();
    for (const call of Object.values(GMAIL_CALLS)) {
      // Google is stubbed to fail, so anything but the refusal means it got through.
      await call(callerFor(USER)).catch((err: unknown) => assert.ok(!refused(err)));
    }
    await assert.rejects(AI_CALLS.parseChat!(callerFor(USER)), refused);
  });
});
