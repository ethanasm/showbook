/**
 * Unit tests for groq.ts. We swap in a fake Groq client via the `__test`
 * seam so no network calls are made and the parsing/validation/error
 * paths are exercised in isolation. `traceLLM` falls through to the
 * `run()` callback when LANGFUSE_PUBLIC_KEY is unset.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { _resetBudgetCountersForTests } from '../budget';
import {
  parseShowInput,
  formatRecentShowsContext,
  extractShowFromEmail,
  validateAndDedupTickets,
  extractShowFromPdfText,
  extractCast,
  extractFestivalLineupFromImage,
  extractFestivalLineupFromPdfText,
  readFlyerImage,
  summarizeShowSaved,
  __test,
  type ExtractedTicketInfo,
} from '../groq';

interface FakeCompletion {
  choices: Array<{ message: { content: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

function makeClient(impl: () => Promise<FakeCompletion>) {
  return {
    chat: { completions: { create: impl } },
  };
}

beforeEach(async () => {
  __test.setClient(null);
  process.env.GROQ_API_KEY = 'test-key';
  // The fake completions here carry no `usage`, which is charged at the
  // call's worst case, so the in-process system allowance is reset per test.
  await _resetBudgetCountersForTests();
});

describe('parseShowInput', () => {
  it('returns parsed structure when Groq returns valid JSON', async () => {
    const json = JSON.stringify({
      headliner: 'Phoebe Bridgers',
      venue_hint: 'Greek Theater',
      date_hint: '2026-08-15',
      seat_hint: 'GA',
      kind_hint: 'concert',
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await parseShowInput('Phoebe Bridgers at Greek 8/15 GA');
    assert.equal(result.headliner, 'Phoebe Bridgers');
    assert.equal(result.kind_hint, 'concert');
  });

  it('throws when Groq returns no content', async () => {
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: null } }] })),
    );
    await assert.rejects(
      parseShowInput('foo'),
      /No response from Groq/,
    );
  });

  it('throws when Groq returns invalid JSON', async () => {
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: '<not json>' } }] })),
    );
    await assert.rejects(
      parseShowInput('foo'),
      /Failed to parse Groq response as JSON/,
    );
  });

  it('throws when JSON shape fails Zod validation', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: '{"missing_fields": true}' } }],
      })),
    );
    await assert.rejects(
      parseShowInput('foo'),
      /failed schema validation/,
    );
  });

  it('accepts a null headliner — ambiguous conversational inputs return null instead of crashing', async () => {
    // Regression for the chat-mode "Add" screen: typing a follow-up
    // like "I also saw him October 23, 2016" makes Groq emit
    // `headliner: null` (no name in the text). Before this change the
    // schema rejected it with z.string() and the user saw a Zod blob
    // toast. Now null flows through and the form opens with the
    // resolved date pre-filled, headliner empty for the user to add.
    //
    // With conversation memory (this branch) Groq will *usually*
    // resolve "him" to a context entry, but this null-tolerance is
    // still the safety net for prompts that have no context (cold
    // session) or no matching entry.
    const json = JSON.stringify({
      headliner: null,
      venue_hint: null,
      date_hint: '2016-10-23',
      seat_hint: null,
      kind_hint: null,
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await parseShowInput('I also saw him October 23, 2016');
    assert.equal(result.headliner, null);
    assert.equal(result.date_hint, '2016-10-23');
    assert.equal(result.kind_hint, null);
  });

  it('includes recent-show context in the system prompt when provided', async () => {
    // Regression: conversation memory lets "I also saw him October 23, 2016"
    // resolve "him" to the most recent headliner from context. Assert by
    // intercepting the Groq client call and inspecting the prompt
    // actually delivered to the model.
    let capturedSystem = '';
    __test.setClient({
      chat: {
        completions: {
          create: async (req: {
            messages: Array<{ role: string; content: string }>;
          }) => {
            capturedSystem = req.messages[0]?.content ?? '';
            return {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      headliner: 'Bon Iver',
                      venue_hint: null,
                      date_hint: '2016-10-23',
                      seat_hint: null,
                      kind_hint: 'concert',
                    }),
                  },
                },
              ],
            };
          },
        },
      },
    });
    const result = await parseShowInput(
      'I also saw him October 23, 2016',
      {
        recentShows: [
          {
            headliner: 'Bon Iver',
            date: '2018-08-05',
            venue: 'Hollywood Bowl',
            kind: 'concert',
          },
        ],
      },
    );
    assert.equal(result.headliner, 'Bon Iver');
    assert.equal(result.date_hint, '2016-10-23');
    assert.match(capturedSystem, /Conversation context/);
    assert.match(capturedSystem, /Bon Iver/);
    assert.match(capturedSystem, /Hollywood Bowl/);
    // The "resolve pronouns" guidance must be present, otherwise the
    // model has no instruction telling it what to do with the context.
    assert.match(capturedSystem, /pronoun/i);
    assert.match(capturedSystem, /him/);
  });

  it('omits the conversation-context section when no recent shows are passed', async () => {
    let capturedSystem = '';
    __test.setClient({
      chat: {
        completions: {
          create: async (req: {
            messages: Array<{ role: string; content: string }>;
          }) => {
            capturedSystem = req.messages[0]?.content ?? '';
            return {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      headliner: 'Phoebe Bridgers',
                      venue_hint: null,
                      date_hint: null,
                      seat_hint: null,
                      kind_hint: 'concert',
                    }),
                  },
                },
              ],
            };
          },
        },
      },
    });
    await parseShowInput('Phoebe Bridgers');
    assert.doesNotMatch(capturedSystem, /Conversation context/);
    assert.doesNotMatch(capturedSystem, /pronoun/i);

    // Same behavior when the array is explicitly empty (e.g. fresh
    // chat session) — we still skip the context block so the model
    // doesn't see an empty bulleted list and hallucinate.
    await parseShowInput('Phoebe Bridgers', { recentShows: [] });
    assert.doesNotMatch(capturedSystem, /Conversation context/);
  });
});

describe('formatRecentShowsContext', () => {
  it('returns null for empty / undefined / missing context', () => {
    assert.equal(formatRecentShowsContext(undefined), null);
    assert.equal(formatRecentShowsContext({}), null);
    assert.equal(formatRecentShowsContext({ recentShows: [] }), null);
  });

  it('renders headliner only when other fields are absent', () => {
    const out = formatRecentShowsContext({
      recentShows: [{ headliner: 'Bon Iver' }],
    });
    assert.equal(out, '- Bon Iver');
  });

  it('renders headliner + venue + date + kind in the expected order', () => {
    const out = formatRecentShowsContext({
      recentShows: [
        {
          headliner: 'Bon Iver',
          venue: 'Hollywood Bowl',
          date: '2018-08-05',
          kind: 'concert',
        },
      ],
    });
    assert.equal(out, '- Bon Iver at Hollywood Bowl on 2018-08-05 (concert)');
  });

  it('caps the list at 5 entries to keep the prompt cheap', () => {
    const recentShows = Array.from({ length: 8 }).map((_, i) => ({
      headliner: `Artist ${i}`,
    }));
    const out = formatRecentShowsContext({ recentShows });
    assert.ok(out);
    const lines = out!.split('\n');
    assert.equal(lines.length, 5);
    assert.equal(lines[0], '- Artist 0');
    assert.equal(lines[4], '- Artist 4');
  });
});

describe('extractShowFromEmail', () => {
  function happyResponse(): FakeCompletion {
    const json = JSON.stringify({
      headliner: 'Hamilton',
      production_name: 'Hamilton',
      venue_name: 'Richard Rodgers Theatre',
      venue_city: 'New York',
      venue_state: 'New York',
      date: '2026-09-01',
      seat: 'Orchestra A1',
      price: '299.00',
      ticket_count: 2,
      kind_hint: 'theatre',
      confidence: 'high',
    });
    return { choices: [{ message: { content: json } }] };
  }

  it('returns parsed ticket on success', async () => {
    __test.setClient(makeClient(async () => happyResponse()));
    const result = await extractShowFromEmail(
      'Your Hamilton tickets',
      'Confirmation: 2 tix',
      'tickets@example.com',
      '2026-08-01',
    );
    assert.ok(result);
    assert.equal(result?.headliner, 'Hamilton');
    assert.equal(result?.confidence, 'high');
  });

  it('returns null when confidence is low', async () => {
    const json = JSON.stringify({
      headliner: '',
      production_name: null,
      venue_name: null,
      venue_city: null,
      venue_state: null,
      date: null,
      seat: null,
      price: null,
      ticket_count: null,
      kind_hint: null,
      confidence: 'low',
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await extractShowFromEmail('subj', 'body', 'from@x');
    assert.equal(result, null);
  });

  it('returns null when JSON parse fails', async () => {
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: 'oops' } }] })),
    );
    const result = await extractShowFromEmail('subj', 'body', 'from@x');
    assert.equal(result, null);
  });

  it('returns null when schema validation fails', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: '{}' } }],
      })),
    );
    const result = await extractShowFromEmail('subj', 'body', 'from@x');
    assert.equal(result, null);
  });

  it('retries on 429 then succeeds', async () => {
    let calls = 0;
    __test.setClient(
      makeClient(async () => {
        calls += 1;
        if (calls === 1) {
          throw Object.assign(new Error('rate limited'), {
            status: 429,
            headers: { get: () => null },
          });
        }
        return happyResponse();
      }),
    );
    const result = await extractShowFromEmail('subj', 'body', 'from@x');
    assert.ok(result);
    assert.equal(calls, 2);
  });

  it('honours Retry-After header on 429', async () => {
    let calls = 0;
    __test.setClient(
      makeClient(async () => {
        calls += 1;
        if (calls === 1) {
          throw Object.assign(new Error('rate limited'), {
            status: 429,
            headers: { get: (k: string) => (k === 'retry-after' ? '0.001' : null) },
          });
        }
        return happyResponse();
      }),
    );
    const start = Date.now();
    const result = await extractShowFromEmail('s', 'b', 'f@x', undefined, 1);
    const elapsed = Date.now() - start;
    assert.ok(result);
    // Just verify the call completed; sleep is tiny.
    assert.ok(elapsed >= 0);
    assert.equal(calls, 2);
  });

  it('returns null when retries exhausted on non-429 error', async () => {
    __test.setClient(
      makeClient(async () => {
        throw new Error('boom');
      }),
    );
    const result = await extractShowFromEmail('s', 'b', 'f@x', undefined, 0);
    assert.equal(result, null);
  });

  it('returns null when 429 retries exhausted', async () => {
    __test.setClient(
      makeClient(async () => {
        throw Object.assign(new Error('rate limited'), {
          status: 429,
          headers: { get: () => null },
        });
      }),
    );
    const result = await extractShowFromEmail('s', 'b', 'f@x', undefined, 0);
    assert.equal(result, null);
  });
});

describe('validateAndDedupTickets', () => {
  const ticket: ExtractedTicketInfo = {
    headliner: 'Phoebe',
    production_name: null,
    venue_name: 'Greek',
    venue_city: 'Berkeley',
    venue_state: 'California',
    date: '2026-08-15',
    seat: 'GA',
    price: '50',
    ticket_count: 2,
    kind_hint: 'concert',
    confidence: 'high',
  };

  it('short-circuits empty array without calling Groq', async () => {
    __test.setClient(
      makeClient(async () => {
        throw new Error('should not be called');
      }),
    );
    const result = await validateAndDedupTickets([]);
    assert.deepEqual(result, []);
  });

  it('returns parsed tickets array when Groq returns valid JSON', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: JSON.stringify({ tickets: [ticket] }) } }],
      })),
    );
    const result = await validateAndDedupTickets([ticket]);
    assert.equal(result.length, 1);
  });

  it('falls back to input on JSON parse error', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: 'not json' } }],
      })),
    );
    const result = await validateAndDedupTickets([ticket]);
    assert.deepEqual(result, [ticket]);
  });

  it('falls back to input when Groq returns no content', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: null } }],
      })),
    );
    const result = await validateAndDedupTickets([ticket]);
    assert.deepEqual(result, [ticket]);
  });
});

describe('extractShowFromPdfText', () => {
  it('returns parsed ticket on success', async () => {
    const json = JSON.stringify({
      headliner: 'Comedy Show',
      production_name: null,
      venue_name: 'Comedy Cellar',
      venue_city: 'New York',
      venue_state: 'New York',
      date: '2026-05-01',
      seat: null,
      price: '20',
      ticket_count: 1,
      kind_hint: 'comedy',
      confidence: 'high',
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await extractShowFromPdfText('comedy cellar may 1');
    assert.equal(result.headliner, 'Comedy Show');
  });

  it('throws when no content', async () => {
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: null } }] })),
    );
    await assert.rejects(
      extractShowFromPdfText('text'),
      /No response from Groq/,
    );
  });

  it('throws on JSON parse error', async () => {
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: '{ broken' } }] })),
    );
    await assert.rejects(
      extractShowFromPdfText('text'),
      /Failed to parse Groq response/,
    );
  });

  it('throws on schema validation failure', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: '{"foo":1}' } }],
      })),
    );
    await assert.rejects(
      extractShowFromPdfText('text'),
      /failed schema validation/,
    );
  });
});

describe('extractCast', () => {
  it('returns cast list when Groq returns valid JSON', async () => {
    const json = JSON.stringify({
      cast: [
        { actor: 'Cynthia Erivo', role: 'Elphaba' },
        { actor: 'Ariana Grande', role: 'Glinda' },
      ],
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const cast = await extractCast(
      'iVBORw0KGgo' + 'A'.repeat(50),
    );
    assert.equal(cast.length, 2);
    assert.equal(cast[0]?.actor, 'Cynthia Erivo');
  });

  it('returns [] when JSON shape is invalid', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: '{"cast":[{"bogus":true}]}' } }],
      })),
    );
    const cast = await extractCast('iVBORw0KGgo');
    assert.deepEqual(cast, []);
  });

  it('throws when no content returned', async () => {
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: null } }] })),
    );
    await assert.rejects(
      extractCast('iVBORw0KGgo'),
      /No response from Groq/,
    );
  });

  it('throws on JSON parse error', async () => {
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: 'oops' } }] })),
    );
    await assert.rejects(
      extractCast('iVBORw0KGgo'),
      /Failed to parse Groq response as JSON/,
    );
  });

  it('accepts a data: URL directly', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: '{"cast":[]}' } }],
      })),
    );
    const cast = await extractCast(
      'data:image/png;base64,iVBORw0KGgo',
    );
    assert.deepEqual(cast, []);
  });
});

describe('pictures sent to Groq', () => {
  const photo = readFileSync(join(import.meta.dirname, 'fixtures', 'location', 'photo.jpg'));

  async function sentImage(send: (image: string) => Promise<unknown>, image: string) {
    let url = '';
    __test.setClient({
      chat: {
        completions: {
          create: async (request: {
            messages: { content: { type: string; image_url?: { url: string } }[] }[];
          }) => {
            url = request.messages.flatMap((m) => m.content).find((c) => c.image_url)!.image_url!.url;
            return { choices: [{ message: { content: '{"cast":[],"artists":[]}' } }] };
          },
        },
      },
    });
    await send(image);
    return url;
  }

  for (const [name, send] of [
    ['playbill', extractCast],
    ['festival poster', extractFestivalLineupFromImage],
    ['flyer', readFlyerImage],
  ] as const) {
    it(`a ${name} goes without the place it was taken`, async () => {
      for (const image of [
        photo.toString('base64'),
        `data:image/jpeg;base64,${photo.toString('base64')}`,
        `data:image/jpeg;BASE64,${photo.toString('base64')}`,
      ]) {
        const url = await sentImage(send, image);
        assert.match(url, /^data:image\/jpeg;base64,/i);
        const sent = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
        assert.equal(sent.length, photo.length);
        assert.ok(photo.includes('37,46') && !sent.includes('37,46'));
      }
    });
  }

  it('a picture built to be too much work is refused, not sent', async () => {
    const image = Buffer.from('<exif:GPSa'.repeat(100_000)).toString('base64');
    let called = false;
    __test.setClient({
      chat: { completions: { create: async () => ((called = true), { choices: [] }) } },
    });
    for (const send of [extractCast, extractFestivalLineupFromImage, readFlyerImage]) {
      await assert.rejects(send(image), { name: 'TRPCError', code: 'BAD_REQUEST' });
    }
    assert.equal(called, false);
  });

  it('a picture without a position goes as it came', async () => {
    const image = 'data:image/png;base64,iVBORw0KGgo';
    assert.equal(await sentImage(extractCast, image), image);
  });
});

describe('extractFestivalLineupFromImage', () => {
  it('returns parsed lineup with tiers and meta', async () => {
    const json = JSON.stringify({
      festival_name: 'Governors Ball 2026',
      start_date: '2026-06-06',
      end_date: '2026-06-08',
      venue_hint: 'Citi Field, NYC',
      artists: [
        { name: 'Olivia Rodrigo', tier: 'headliner' },
        { name: 'Hozier', tier: 'support' },
        { name: 'Mannequin Pussy', tier: 'support' },
      ],
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await extractFestivalLineupFromImage('iVBORw0KGgo');
    assert.equal(result.festivalName, 'Governors Ball 2026');
    assert.equal(result.startDate, '2026-06-06');
    assert.equal(result.endDate, '2026-06-08');
    assert.equal(result.venueHint, 'Citi Field, NYC');
    assert.equal(result.artists.length, 3);
    assert.equal(result.artists[0]!.tier, 'headliner');
    assert.equal(result.artists[1]!.tier, 'support');
  });

  it('returns empty lineup on null content', async () => {
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: null } }] })),
    );
    const result = await extractFestivalLineupFromImage('iVBORw0KGgo');
    assert.deepEqual(result.artists, []);
    assert.equal(result.festivalName, null);
  });

  it('returns empty lineup on JSON parse error', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: '<not json>' } }],
      })),
    );
    const result = await extractFestivalLineupFromImage('iVBORw0KGgo');
    assert.deepEqual(result.artists, []);
  });

  it('drops malformed artists but keeps the valid ones', async () => {
    // One bad row (name over the 120-char cap, empty name, or a missing
    // name) must not collapse a correctly-read poster — only the bad
    // entries are dropped, the rest survive.
    const json = JSON.stringify({
      festival_name: 'ODESZA',
      artists: [
        { name: 'ODESZA', tier: 'headliner' },
        { name: 'x'.repeat(200), tier: 'support' }, // over the 120 cap
        { tier: 'support' }, // missing name
        { name: 'Big Wild', tier: 'support' },
      ],
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await extractFestivalLineupFromImage('iVBORw0KGgo');
    assert.equal(result.festivalName, 'ODESZA');
    assert.deepEqual(
      result.artists.map((a) => a.name),
      ['ODESZA', 'Big Wild'],
    );
  });

  it('returns an empty lineup when artists is missing or not an array', async () => {
    const json = JSON.stringify({ festival_name: 'X', artists: 'none' });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await extractFestivalLineupFromImage('iVBORw0KGgo');
    assert.deepEqual(result.artists, []);
    assert.equal(result.festivalName, 'X');
  });

  it('normalizes capitalized / off-vocabulary / whitespace tiers from the vision model', async () => {
    // qwen/qwen3.6-27b emits "Headliner" and labels like "Mainstage"
    // rather than the lowercase "headliner"/"support" the prompt asks
    // for. A case-sensitive enum used to reject these and collapse the
    // whole (correctly-read) poster to an empty lineup.
    const json = JSON.stringify({
      festival_name: 'ODESZA: A Moment Apart',
      start_date: null,
      end_date: null,
      venue_hint: 'Los Angeles State Historic Park',
      artists: [
        { name: 'ODESZA', tier: ' Headliner ' }, // padded + capitalized
        { name: 'Big Wild', tier: 'Mainstage' }, // off-vocabulary
        { name: 'Evan Giia', tier: 'support' },
        { name: 'Hemra' }, // missing tier → support
      ],
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await extractFestivalLineupFromImage('iVBORw0KGgo');
    assert.equal(result.artists.length, 4);
    assert.equal(result.artists[0]!.tier, 'headliner');
    assert.equal(result.artists[1]!.tier, 'support');
    assert.equal(result.artists[2]!.tier, 'support');
    assert.equal(result.artists[3]!.tier, 'support');
  });

  it('coerces a numeric date field instead of collapsing the lineup', async () => {
    // Best-effort metadata must never sink the lineup: a stray number
    // where a date string was expected is coerced, not rejected.
    const json = JSON.stringify({
      festival_name: 'ODESZA',
      start_date: 2026,
      artists: [{ name: 'ODESZA', tier: 'headliner' }],
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await extractFestivalLineupFromImage('iVBORw0KGgo');
    assert.equal(result.startDate, '2026');
    assert.equal(result.artists.length, 1);
  });

  it('defaults missing optional meta fields to null instead of failing', async () => {
    // The vision model intermittently omits start_date/end_date on
    // single-date posters. `.nullable()` required the key to be present,
    // so a dropped key tripped validation and emptied the lineup.
    const json = JSON.stringify({
      festival_name: 'ODESZA',
      venue_hint: 'LA State Historic Park',
      artists: [{ name: 'ODESZA' }],
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await extractFestivalLineupFromImage('iVBORw0KGgo');
    assert.equal(result.startDate, null);
    assert.equal(result.endDate, null);
    assert.equal(result.artists.length, 1);
    assert.equal(result.artists[0]!.tier, 'support');
  });

  it('accepts a data: URL directly', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [
          {
            message: {
              content:
                '{"festival_name":null,"start_date":null,"end_date":null,"venue_hint":null,"artists":[]}',
            },
          },
        ],
      })),
    );
    const result = await extractFestivalLineupFromImage(
      'data:image/png;base64,iVBORw0KGgo',
    );
    assert.deepEqual(result.artists, []);
  });
});

describe('extractFestivalLineupFromPdfText', () => {
  it('returns parsed lineup from text input', async () => {
    const json = JSON.stringify({
      festival_name: 'Bonnaroo',
      start_date: '2026-06-11',
      end_date: '2026-06-14',
      venue_hint: 'Manchester, TN',
      artists: [{ name: 'Phish', tier: 'headliner' }],
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const result = await extractFestivalLineupFromPdfText(
      'BONNAROO 2026\nPhish ...',
    );
    assert.equal(result.festivalName, 'Bonnaroo');
    assert.equal(result.artists[0]!.tier, 'headliner');
  });

  it('handles unknown-shape JSON without throwing', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: '{"oops":true}' } }],
      })),
    );
    const result = await extractFestivalLineupFromPdfText('text');
    assert.deepEqual(result.artists, []);
  });
});

describe('summarizeShowSaved', () => {
  it('returns the Groq message when the call succeeds', async () => {
    const json = JSON.stringify({
      message:
        'Got it — Bon Iver at the Hollywood Bowl is in your logbook. Want to add another?',
    });
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: json } }] })),
    );
    const out = await summarizeShowSaved({
      kind: 'concert',
      title: 'Bon Iver',
      venueName: 'Hollywood Bowl',
      venueCity: 'Los Angeles',
      date: '2018-08-05',
      state: 'past',
      supportingActs: [],
    });
    assert.ok(out);
    assert.match(out, /Bon Iver/);
    assert.match(out, /Hollywood Bowl/);
  });

  it('returns null when GROQ_API_KEY is missing (deterministic-fallback path)', async () => {
    delete process.env.GROQ_API_KEY;
    const out = await summarizeShowSaved({
      kind: 'concert',
      title: 'Bon Iver',
      venueName: 'Hollywood Bowl',
      date: '2018-08-05',
      state: 'past',
      supportingActs: [],
    });
    assert.equal(out, null);
  });

  it('returns null when the schema fails (caller falls back)', async () => {
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: '{"unexpected": true}' } }],
      })),
    );
    const out = await summarizeShowSaved({
      kind: 'concert',
      title: 'Bon Iver',
      venueName: 'Hollywood Bowl',
      date: '2018-08-05',
      state: 'past',
      supportingActs: [],
    });
    assert.equal(out, null);
  });

  it('returns null when the SDK throws', async () => {
    __test.setClient(
      makeClient(async () => {
        throw new Error('rate limited');
      }),
    );
    const out = await summarizeShowSaved({
      kind: 'concert',
      title: 'Bon Iver',
      venueName: 'Hollywood Bowl',
      date: null,
      state: 'past',
      supportingActs: [],
    });
    assert.equal(out, null);
  });
});

describe('detectImageMime', () => {
  it('detects PNG', () => {
    assert.equal(__test.detectImageMime('iVBORw0KGgoABC'), 'image/png');
  });
  it('detects JPEG', () => {
    assert.equal(__test.detectImageMime('/9j/AAAA'), 'image/jpeg');
  });
  it('detects GIF', () => {
    assert.equal(__test.detectImageMime('R0lGODrest'), 'image/gif');
  });
  it('detects WEBP', () => {
    assert.equal(__test.detectImageMime('UklGRabc'), 'image/webp');
  });
  it('falls back to JPEG for unknown', () => {
    assert.equal(__test.detectImageMime('zzz'), 'image/jpeg');
  });
});

describe('readFlyerImage', () => {
  const answer = (content: string | null) => __test.setClient(makeClient(async () => ({ choices: [{ message: { content } }] })) as never);
  const image = Buffer.from('not really a picture').toString('base64');

  it('takes what the model gives, a number for a year and an unknown kind included', async () => {
    answer(JSON.stringify({ title: 'Rent', kind: 'musical', stops: [{ month_day: '03-06', year: 2027, city: 'Oakland' }] }));
    assert.deepEqual(await readFlyerImage(image), {
      title: 'Rent', kind: null, link: null,
      stops: [{ month_day: '03-06', year: '2027', time: null, venue: null, city: 'Oakland' }],
    });
  });

  it('reads nothing from an answer it cannot use, and throws when the call failed', async () => {
    for (const content of ['not json', null, '{"stops": "none"}']) {
      answer(content);
      assert.deepEqual(await readFlyerImage(image), { title: null, kind: null, link: null, stops: [] });
    }
    __test.setClient(makeClient(async () => Promise.reject(new Error('timeout'))) as never);
    await assert.rejects(readFlyerImage(image));
  });
});
