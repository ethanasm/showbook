/**
 * Unit tests for scrapers/llm.ts. We swap the Groq client through the
 * `__test` seam and validate the prompt + Zod + anti-hallucination
 * pipeline without making real LLM calls.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { extractEventsFromPage, __test, type LlmExtractInput } from '../llm';

interface FakeCompletion {
  choices: Array<{ message: { content: string | null } }>;
  usage?: { total_tokens?: number };
}

function makeClient(impl: () => Promise<FakeCompletion>) {
  return { chat: { completions: { create: impl } } };
}

const baseInput: LlmExtractInput = {
  pageText: 'The Phoebe Bridgers tour kicks off Aug 15 2026 at the Greek Theater.',
  pageTitle: 'Phoebe Bridgers Tour',
  pageUrl: 'https://example.com/tour',
  links: new Set(['https://example.com/tour/berkeley']),
  venueName: 'Greek Theater',
  venueCity: 'Berkeley',
  venueRegion: 'California',
  venueDescriptor: 'concerts',
  todayISO: '2026-04-30',
};

beforeEach(() => {
  __test.setClient(null);
});

describe('buildSystemPrompt', () => {
  it('mentions venue name + city + region + descriptor', () => {
    const prompt = __test.buildSystemPrompt(baseInput);
    assert.match(prompt, /Greek Theater/);
    assert.match(prompt, /Berkeley/);
    assert.match(prompt, /California/);
    assert.match(prompt, /concerts/);
    assert.match(prompt, /2026-04-30/);
  });

  it('omits region when null', () => {
    const prompt = __test.buildSystemPrompt({ ...baseInput, venueRegion: null });
    assert.doesNotMatch(prompt, /Berkeley,/);
  });
});

describe('normalizeForQuoteMatch', () => {
  it('lowercases and collapses whitespace', () => {
    assert.equal(__test.normalizeForQuoteMatch('  Hello   World\n\t!  '), 'hello world !');
    assert.equal(__test.normalizeForQuoteMatch('DEC 11 \u2013 FEB 6, it\u2019s'), "dec 11 - feb 6, it's");
  });
});

describe('extractEventsFromPage', () => {
  it('accepts events whose sourceQuote appears in the page', async () => {
    const eventJson = JSON.stringify({
      events: [
        {
          title: 'Phoebe Bridgers',
          startDate: '2026-08-15',
          sourceQuote: 'Phoebe Bridgers tour',
        },
      ],
    });
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: eventJson } }],
        usage: { total_tokens: 123 },
      })),
    );
    const result = await extractEventsFromPage(baseInput);
    assert.equal(result.events.length, 1);
    assert.equal(result.rejected.length, 0);
    assert.equal(result.tokensUsed, 123);
  });

  it('rejects events whose sourceQuote is not in the page', async () => {
    const eventJson = JSON.stringify({
      events: [
        {
          title: 'Made up',
          startDate: '2026-08-15',
          sourceQuote: 'this text is nowhere on the page',
        },
      ],
    });
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: eventJson } }],
        usage: { total_tokens: 50 },
      })),
    );
    const result = await extractEventsFromPage(baseInput);
    assert.equal(result.events.length, 0);
    assert.equal(result.rejected.length, 1);
  });

  it('fails on an unreadable answer instead of reporting no events', async () => {
    for (const content of ['<not json>', '{"events":3}', null]) {
      __test.setClient(makeClient(async () => ({ choices: [{ message: { content } }] })));
      await assert.rejects(() => extractEventsFromPage(baseInput), /unreadable answer/);
    }
  });

  it('accepts null for fields the model has nothing for, and only links on the page', async () => {
    const event = {
      title: 'Phoebe Bridgers',
      startDate: '2026-08-15',
      endDate: null,
      supportActs: null,
      sourceQuote: 'Phoebe Bridgers tour',
    };
    const urls = [null, 'https://example.com/tour/berkeley', 'https://example.com/invented'];
    __test.setClient(
      makeClient(async () => ({
        choices: [
          { message: { content: JSON.stringify({ events: urls.map((url, i) => ({ ...event, startDate: `2026-08-1${i}`, url })) }) } },
        ],
      })),
    );
    const result = await extractEventsFromPage(baseInput);
    assert.deepEqual(
      Object.fromEntries(result.events.map((e) => [e.startDate, e.url])),
      {
        '2026-08-10': null,
        '2026-08-11': 'https://example.com/tour/berkeley',
        '2026-08-12': null,
      },
    );
  });

  it('drops a show with no real date and keeps the rest', async () => {
    const event = { title: 'Rent', sourceQuote: 'Greek Theater' };
    const dates = ['2026-08-15', null, '2026-09', '2027-02-29'];
    const content = JSON.stringify({ events: dates.map((startDate) => ({ ...event, startDate })) });
    __test.setClient(makeClient(async () => ({ choices: [{ message: { content } }] })));
    const result = await extractEventsFromPage(baseInput);
    assert.deepEqual(result.events.map((e) => e.startDate), ['2026-08-15']);
    assert.equal(result.invalid, 3);
  });

  it('partitions accepted vs rejected when mixed', async () => {
    const eventJson = JSON.stringify({
      events: [
        {
          title: 'Real',
          startDate: '2026-08-15',
          sourceQuote: 'Greek Theater',
        },
        {
          title: 'Fake',
          startDate: '2026-09-01',
          sourceQuote: 'totally not in the page text 12345',
        },
      ],
    });
    __test.setClient(
      makeClient(async () => ({
        choices: [{ message: { content: eventJson } }],
      })),
    );
    const result = await extractEventsFromPage(baseInput);
    assert.equal(result.events.length, 1);
    assert.equal(result.rejected.length, 1);
    assert.equal(result.events[0]?.title, 'Real');
    assert.equal(result.rejected[0]?.title, 'Fake');
  });

  it('drops an event with a quote too short to prove anything', async () => {
    const events = [{ title: 'Short', startDate: '2026-08-15', sourceQuote: ' a ' }];
    __test.setClient(
      makeClient(async () => ({ choices: [{ message: { content: JSON.stringify({ events }) } }] })),
    );
    const result = await extractEventsFromPage(baseInput);
    assert.equal(result.events.length, 0);
    assert.equal(result.rejected.length, 1);
  });
});

describe('long pages', () => {
  // A year of nightly shows, one line each, under month headings.
  const lines: string[] = [];
  for (let m = 1; m <= 12; m++) {
    lines.push(new Date(2027, m - 1, 1).toLocaleString('en-US', { month: 'long' }) + ' 2027');
    for (let d = 1; d <= 28; d++) lines.push(`${d} Show ${m}-${d} (https://example.com/e/${m}-${d}/tickets)`);
  }
  const pageText = lines.join('\n');

  /** Answers like the model would, and fails when asked for too much at once. */
  function reader(maxEvents: number) {
    let calls = 0;
    const client = {
      chat: {
        completions: {
          create: async (req: { messages: Array<{ content: string }> }) => {
            calls++;
            const prompt = req.messages[1]!.content;
            // The month comes from the headings, as on a page of bare day numbers.
            let heading = /under the heading: (.+)/.exec(prompt)?.[1];
            const events: Array<Record<string, string>> = [];
            for (const line of prompt.split('Page content:\n')[1]!.split('\n')) {
              if (/^[A-Z][a-z]+ 2027$/.test(line)) heading = line;
              const day = /^(\d+) (Show \S+) /.exec(line);
              if (!day) continue;
              const month = heading ? new Date(`${heading.replace(' ', ' 1, ')}`).getMonth() + 1 : 0;
              events.push({
                title: day[2]!,
                startDate: `2027-${String(month).padStart(2, '0')}-${day[1]!.padStart(2, '0')}`,
                sourceQuote: day[2]!,
              });
            }
            const content = JSON.stringify({ events });
            return {
              choices: [{ message: { content: events.length > maxEvents ? content.slice(0, 500) : content } }],
              usage: { total_tokens: 10 },
            };
          },
        },
      },
    };
    return { client, calls: () => calls };
  }

  const expected = new Set<string>();
  for (let m = 1; m <= 12; m++) {
    for (let d = 1; d <= 28; d++) {
      expected.add(`Show ${m}-${d} 2027-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
  }
  const found = (events: Array<{ title: string; startDate: string }>) =>
    new Set(events.map((e) => `${e.title} ${e.startDate}`));

  it('reads every part, with the right month for each night', async () => {
    const { client, calls } = reader(1_000);
    __test.setClient(client);
    const result = await extractEventsFromPage({ ...baseInput, pageText });
    assert.deepEqual(found(result.events), expected);
    assert.equal(calls(), __test.splitText(pageText).length);
    assert.equal(result.tokensUsed, calls() * 10);
    assert.ok(calls() > 1);
  });

  it('asks again in halves when an answer was cut short', async () => {
    const { client } = reader(60);
    __test.setClient(client);
    const result = await extractEventsFromPage({ ...baseInput, pageText });
    assert.deepEqual(found(result.events), expected);
  });

  it('tells a part which month it starts in', () => {
    const parts = __test.splitText(pageText);
    assert.equal(parts[0]!.heading, null);
    for (const part of parts.slice(1)) {
      const month = Number(/^\d+ Show (\d+)-/.exec(part.text)?.[1]);
      const heading = new Date(`${part.heading} 1`).getMonth() + 1;
      if (month) assert.equal(heading, month);
    }
  });

  it('splits text without line breaks and always ends', () => {
    assert.equal(__test.splitText('x'.repeat(35_000)).map((p) => p.text).join(''), 'x'.repeat(35_000));
  });
});
