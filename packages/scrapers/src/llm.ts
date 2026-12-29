import Groq from 'groq-sdk';
import { z } from 'zod';
import { child } from '@showbook/observability';
import {
  LlmCallError,
  LlmEmptyResponseError,
  LlmParseError,
  LlmValidationError,
  promptTokenBound,
  withLlmRetry,
} from '@showbook/api';

const MODEL = 'openai/gpt-oss-120b';
// Sent as `max_completion_tokens` and used as the output half of the spend
// reservation, so the two must stay the same number.
const MAX_OUTPUT_TOKENS = 8000;
/** Page text per call. A dense calendar packs about 50 shows into this. */
const PART_CHARS = 10_000;
/** Text repeated from the end of the part before, so no show is cut in two. */
const OVERLAP_CHARS = 800;
/** A part this short that still gets no readable answer is not worth splitting. */
const MIN_SPLIT_CHARS = 2_500;

let _groq: Pick<Groq, 'chat'> | null = null;
function groq(): Pick<Groq, 'chat'> {
  // No SDK retries, for the reason given in packages/api/src/groq.ts:
  // `withLlmRetry` owns retrying, under one spend reservation.
  if (!_groq) _groq = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0 });
  return _groq;
}
const log = child({ component: 'scrapers.llm' });

export const __test = {
  setClient(client: unknown): void {
    _groq = client as Pick<Groq, 'chat'> | null;
  },
  buildSystemPrompt: (input: LlmExtractInput): string => buildSystemPrompt(input),
  splitText: (text: string): PagePart[] => splitText(text),
  normalizeForQuoteMatch: (s: string): string => normalizeForQuoteMatch(s),
};

const eventSchema = z.object({
  title: z.string().min(1),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // The model writes null for a field it has nothing for.
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
  url: z.string().nullish(),
  supportActs: z.array(z.string()).nullish(),
  sourceQuote: z.string().min(3),
});

const responseSchema = z.object({
  events: z.array(eventSchema),
});

export type ExtractedEvent = z.infer<typeof eventSchema>;

export interface LlmExtractInput {
  pageText: string;
  pageTitle: string;
  pageUrl: string;
  /** Every link on the page: an event's `url` must be one of them. */
  links: ReadonlySet<string>;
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
    `Today's date is ${input.todayISO}. Include every event that is still to`,
    `come, and every run that has already opened but whose last date is today`,
    `or later. Leave out events that are over.`,
    `Each event is an object with "title", "startDate", "endDate", "url",`,
    `"supportActs" and "sourceQuote". Dates are YYYY-MM-DD.`,
    `For multi-night theatre productions, return a single entry with both`,
    `startDate and endDate set to the run's first and last performance, as the`,
    `page gives them, even when startDate is in the past.`,
    `A date range may give the year only once: "FEB 19 - APR 3, 2027" starts in 2027.`,
    `Link addresses follow their text in parentheses and images appear as`,
    `[image: description]. Set "url" to the event's own page or ticket link,`,
    `copied exactly from the page, or null if it has none.`,
    `An image description can be wrong, copied from another event. When it`,
    `disagrees with the event's link address, take the title from the address.`,
    `For each event, include a "sourceQuote" — a short verbatim substring`,
    `from the page that proves the event exists. The substring must be`,
    `directly quotable; do not paraphrase.`,
    `A long page is sent in parts, so the text may start or stop part-way:`,
    `leave out an event whose date is not in the text you were given.`,
    `Reply with a JSON object of the form`,
    `{"events": [...]} (an object with an "events" array key — not a bare array),`,
    `no commentary.`,
  ].join(' ');
}

interface PagePart {
  text: string;
  /** The last month heading before this part, for pages that list bare day numbers. */
  heading: string | null;
}

const MONTH_HEADING =
  /^(?:january|february|march|april|may|june|july|august|september|october|november|december),?(?: \d{4})?$/i;

/** Cut the text into parts of about `PART_CHARS`, at line breaks. */
function splitText(text: string): PagePart[] {
  const parts: PagePart[] = [];
  let heading: string | null = null;
  let start = 0;
  for (;;) {
    let end = text.length;
    if (end - start > PART_CHARS) {
      const newline = text.lastIndexOf('\n', start + PART_CHARS);
      end = newline > start + OVERLAP_CHARS ? newline : start + PART_CHARS;
    }
    parts.push({ text: text.slice(start, end), heading });
    if (end === text.length) return parts;
    const overlap = text.indexOf('\n', end - OVERLAP_CHARS);
    const next = overlap !== -1 && overlap < end ? overlap + 1 : end;
    heading =
      text
        .slice(start, next)
        .split('\n')
        .filter((line) => MONTH_HEADING.test(line))
        .at(-1) ?? heading;
    start = next;
  }
}

/**
 * List the events on a page. A long page goes to the model in parts, because
 * one answer can't hold a full season. Drop any event whose `sourceQuote` is
 * not a substring of the page text: that's the anti-hallucination guard.
 */
export async function extractEventsFromPage(
  input: LlmExtractInput,
): Promise<LlmExtractResult> {
  const found: ExtractedEvent[] = [];
  let tokensUsed = 0;
  const parts = splitText(input.pageText);
  while (parts.length > 0) {
    const part = parts.shift()!;
    try {
      const answer = await extractFromPart(input, part);
      found.push(...answer.events);
      tokensUsed += answer.tokensUsed;
    } catch (err) {
      // Most likely too many events for one answer: ask about each half.
      if (!(err instanceof UnreadableAnswerError) || part.text.length < MIN_SPLIT_CHARS) throw err;
      const middle = part.text.indexOf('\n', part.text.length / 2);
      if (middle === -1) throw err;
      const from = part.text.lastIndexOf('\n', middle - OVERLAP_CHARS) + 1;
      parts.unshift(
        { text: part.text.slice(0, middle), heading: part.heading },
        { text: part.text.slice(from || middle), heading: part.heading },
      );
    }
  }

  const accepted: ExtractedEvent[] = [];
  const rejected: ExtractedEvent[] = [];

  // Anti-hallucination: every event must include a sourceQuote that appears
  // verbatim in the page text. The check ignores case, whitespace and the
  // style of dashes and quotes, to avoid false negatives from minor formatting differences.
  const haystack = normalizeForQuoteMatch(input.pageText);
  for (const event of found) {
    const needle = normalizeForQuoteMatch(event.sourceQuote);
    if (needle.length >= 3 && haystack.includes(needle)) {
      accepted.push({ ...event, url: event.url && input.links.has(event.url) ? event.url : null });
    } else {
      rejected.push(event);
    }
  }

  return { events: dropRepeats(accepted), rejected, tokensUsed };
}

/** Parts overlap, and a calendar may list a show twice (as a poster and in a grid). */
function dropRepeats(events: ExtractedEvent[]): ExtractedEvent[] {
  const kept = new Map<string, ExtractedEvent>();
  // Events with a link first, so a repeat without one is the one that goes.
  for (const event of [...events].sort((a, b) => Number(!a.url) - Number(!b.url))) {
    const night = `${normalizeForQuoteMatch(event.title)}|${event.startDate}`;
    const key = event.url ? `${night}|${event.url}` : night;
    if (kept.has(key) || kept.has(night)) continue;
    if (!event.url && [...kept.keys()].some((k) => k.startsWith(`${night}|`))) continue;
    kept.set(key, event);
  }
  return [...kept.values()];
}

class UnreadableAnswerError extends Error {}

/** One Groq call in structured-output mode, validated against `responseSchema`. */
async function extractFromPart(
  input: LlmExtractInput,
  part: PagePart,
): Promise<{ events: ExtractedEvent[]; tokensUsed: number }> {
  const systemPrompt = buildSystemPrompt(input);
  const userPrompt = [
    `Page title: ${input.pageTitle}`,
    `Page URL: ${input.pageUrl}`,
    ...(part.heading ? [`This part continues under the heading: ${part.heading}`] : []),
    `\nPage content:\n${part.text}`,
  ].join('\n');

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
  try {
    const { events } = await withLlmRetry({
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
      // A page in parts is several calls in a row, which can meet Groq's
      // per-minute limit.
      retries: 3,
    });
    return { events, tokensUsed };
  } catch (err) {
    // The request itself failed: surface the provider's error, as before.
    if (err instanceof LlmCallError && !isInvalidJson(err.underlyingCause)) {
      throw err.underlyingCause ?? err;
    }
    if (
      err instanceof LlmCallError ||
      err instanceof LlmEmptyResponseError ||
      err instanceof LlmParseError ||
      err instanceof LlmValidationError
    ) {
      // Not "no events": the run is recorded as failed and tried again.
      log.warn({ err, event: 'scrapers.llm.schema_invalid', pageUrl: input.pageUrl }, 'Schema validation failed');
      throw new UnreadableAnswerError('The AI model gave an unreadable answer for this page', { cause: err });
    }
    throw err;
  }
}

/** Groq checks JSON mode itself, and answers 400 when the output was cut short. */
function isInvalidJson(err: unknown): boolean {
  return err instanceof Error && err.message.includes('json_validate_failed');
}

function normalizeForQuoteMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}
