import Groq from 'groq-sdk';
import { z } from 'zod';
import { child } from '@showbook/observability';
import {
  LlmCallError,
  LlmEmptyResponseError,
  LlmParseError,
  LlmValidationError,
  groqFetch,
  promptTokenBound,
  withLlmRetry,
} from '@showbook/api';

const MODEL = 'openai/gpt-oss-120b';
// Sent as `max_completion_tokens` and used as the output half of the spend
// reservation, so the two must stay the same number.
const MAX_OUTPUT_TOKENS = 4000;

let _groq: Pick<Groq, 'chat'> | null = null;
function groq(): Pick<Groq, 'chat'> {
  // No SDK retries, for the reason given in packages/api/src/groq.ts:
  // `withLlmRetry` owns retrying, under one spend reservation.
  if (!_groq) _groq = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0, fetch: groqFetch });
  return _groq;
}
const log = child({ component: 'scrapers.llm' });

export const __test = {
  setClient(client: unknown): void {
    _groq = client as Pick<Groq, 'chat'> | null;
  },
  buildSystemPrompt: (input: LlmExtractInput): string => buildSystemPrompt(input),
  normalizeForQuoteMatch: (s: string): string => normalizeForQuoteMatch(s),
};

const eventSchema = z.object({
  title: z.string().min(1),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  url: z.string().url().optional(),
  supportActs: z.array(z.string()).optional(),
  sourceQuote: z.string().min(3),
});

const responseSchema = z.object({
  events: z.array(eventSchema).max(50),
});

export type ExtractedEvent = z.infer<typeof eventSchema>;

export interface LlmExtractInput {
  pageText: string;
  pageTitle: string;
  pageUrl: string;
  venueName: string;
  venueCity: string;
  venueRegion: string | null;
  /** "theatre productions" | "concerts" | "comedy shows" — derived by caller. */
  venueDescriptor: string;
  /** ISO YYYY-MM-DD, used to instruct the LLM to skip past dates. */
  todayISO: string;
}

export interface LlmExtractResult {
  events: ExtractedEvent[];
  rejected: ExtractedEvent[];
  tokensUsed: number;
}

/**
 * Build the system prompt server-side using venue context. Users do NOT
 * supply prompt text — only the URL — so this prompt is the only thing
 * directing extraction.
 */
function buildSystemPrompt(input: LlmExtractInput): string {
  const region = input.venueRegion ? `, ${input.venueRegion}` : '';
  return [
    `You extract upcoming live events from a webpage for the venue`,
    `"${input.venueName}" located in ${input.venueCity}${region}.`,
    `This venue typically hosts ${input.venueDescriptor}.`,
    `Today's date is ${input.todayISO}. Only include events on or after today.`,
    `For multi-night theatre productions, return a single entry with both`,
    `startDate and endDate set to the run's first and last performance.`,
    `For each event, include a "sourceQuote" — a short verbatim substring`,
    `from the page that proves the event exists. The substring must be`,
    `directly quotable; do not paraphrase.`,
    `Return at most 50 events. Reply with a JSON object of the form`,
    `{"events": [...]} (an object with an "events" array key — not a bare array),`,
    `no commentary.`,
  ].join(' ');
}

/**
 * Call Groq with structured-output mode and validate every returned event
 * against `responseSchema`. Drop any event whose `sourceQuote` is not a
 * substring of the rendered page text — that's the anti-hallucination guard.
 */
export async function extractEventsFromPage(
  input: LlmExtractInput,
): Promise<LlmExtractResult> {
  const systemPrompt = buildSystemPrompt(input);
  const userPrompt = `Page title: ${input.pageTitle}\nPage URL: ${input.pageUrl}\n\nPage content:\n${input.pageText}`;

  const messages = [
    { role: 'system' as const, content: systemPrompt },
    { role: 'user' as const, content: userPrompt },
  ];

  // Through `withLlmRetry` so the call is priced and charged like every
  // other Groq call. The scraper runs from a cron with no user behind it, so
  // the charge lands on the fixed daily system allowance; when that is used
  // up the call is refused with a `DailyLimitError`, which the run loop
  // treats as "stop for today".
  let tokensUsed = 0;
  let parsed: { events: ExtractedEvent[] };
  try {
    parsed = await withLlmRetry({
      name: 'scrapers.extractEventsFromPage',
      model: MODEL,
      tracedInput: messages,
      modelParameters: {
        temperature: 0.1,
        response_format: 'json_object',
        max_completion_tokens: MAX_OUTPUT_TOKENS,
        reasoning_effort: 'low',
      },
      metadata: { venueName: input.venueName, venueCity: input.venueCity, pageUrl: input.pageUrl },
      run: async () => {
        const completion = await groq().chat.completions.create({
          model: MODEL,
          messages,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          max_completion_tokens: MAX_OUTPUT_TOKENS,
          reasoning_effort: 'low',
        });
        tokensUsed = completion.usage?.total_tokens ?? 0;
        return completion;
      },
      maxInputTokens: promptTokenBound(messages),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      schema: responseSchema,
    });
  } catch (err) {
    // The request itself failed: surface the provider's error, as before.
    if (err instanceof LlmCallError) throw err.underlyingCause ?? err;
    if (
      err instanceof LlmEmptyResponseError ||
      err instanceof LlmParseError ||
      err instanceof LlmValidationError
    ) {
      log.error({ err, event: 'scrapers.llm.schema_invalid', pageUrl: input.pageUrl }, 'Schema validation failed');
      return { events: [], rejected: [], tokensUsed };
    }
    throw err;
  }

  const accepted: ExtractedEvent[] = [];
  const rejected: ExtractedEvent[] = [];

  // Anti-hallucination: every event must include a sourceQuote that appears
  // verbatim in the page text. We do a case-insensitive whitespace-tolerant
  // check to avoid false negatives from minor formatting differences.
  const haystack = normalizeForQuoteMatch(input.pageText);
  for (const event of parsed.events) {
    const needle = normalizeForQuoteMatch(event.sourceQuote);
    if (needle.length >= 3 && haystack.includes(needle)) {
      accepted.push(event);
    } else {
      rejected.push(event);
    }
  }

  return { events: accepted, rejected, tokensUsed };
}

function normalizeForQuoteMatch(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}
