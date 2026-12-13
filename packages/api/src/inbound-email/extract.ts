/**
 * Ticket extraction for forwarded mail, with failures left visible.
 *
 * `extractShowFromEmail` in `groq.ts` turns every failure into `null`, which
 * is right for the Gmail scan (skip the message, the user is watching and
 * can scan again) and wrong here. Nobody is watching a forwarded message: if
 * Groq is down, or the budget is spent, and that reads as "not a ticket",
 * the message is recorded, accepted, and deduplicated away when the sender
 * tries again. The ticket is gone and the user is never told.
 *
 * So this makes the same call (same prompt, model, schema and generation
 * name, through the same `withLlmRetry`) and lets the error out, and
 * `classifyLlmFailure` sorts errors into what the pipeline should do.
 *
 * The model, reasoning effort and schema repeat private constants in
 * `groq.ts`; `inbound-extract.test.ts` fails if they drift apart. Fold this
 * into `groq.ts` as a throwing variant when that file is next open for
 * edits.
 */

import Groq from 'groq-sdk';
import { z } from 'zod';
import type { ExtractedTicketInfo } from '../groq';
import {
  LlmCallError,
  LlmEmptyResponseError,
  LlmParseError,
  LlmValidationError,
  promptTokenBound,
  withLlmRetry,
} from '../llm-call';
import { EXTRACT_SHOW_FROM_EMAIL_PROMPT } from '../llm-prompts';
import { isDailyLimit } from './charge';

export const INBOUND_MODEL = 'openai/gpt-oss-120b';
const REASONING_EFFORT = 'low' as const;
const BODY_CHARS = 8000;
// Same as the Gmail scan's `MAX_OUT_SMALL` in ../groq.ts: sent as
// `max_completion_tokens` and used as the output half of the spend
// reservation, so the two must stay one number.
const MAX_OUTPUT_TOKENS = 4096;

const ticketSchema = z.object({
  headliner: z.string(),
  production_name: z.string().nullable(),
  venue_name: z.string().nullable(),
  venue_city: z.string().nullable(),
  venue_state: z.string().nullable(),
  date: z.string().nullable(),
  seat: z.string().nullable(),
  price: z.string().nullable(),
  ticket_count: z.number().nullable(),
  kind_hint: z.enum(['concert', 'theatre', 'comedy', 'festival']).nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
});

let client: Groq | null = null;
function groq(): Groq {
  if (client) return client;
  if (!process.env.GROQ_API_KEY) {
    // A missing key is the operator's to fix, and the mail should still be
    // there when it is: an error with no status classifies as "retry".
    throw new LlmCallError('GROQ_API_KEY is not set');
  }
  // No SDK retries (see ../groq.ts): `withLlmRetry` retries under one
  // spend reservation, and a resent timed-out request can bill twice.
  client = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0 });
  return client;
}

export const __test = {
  setClient(next: unknown): void {
    client = next as Groq | null;
  },
};

/**
 * The ticket in an email body. Throws when the call itself fails (see
 * `classifyLlmFailure`); a low-confidence or headliner-less answer is
 * returned as it is, for the caller's own "usable" rule.
 */
export async function extractTicketFromEmail(
  subject: string,
  body: string,
  from: string,
  date?: string,
): Promise<ExtractedTicketInfo> {
  const messages = [
    { role: 'system' as const, content: EXTRACT_SHOW_FROM_EMAIL_PROMPT },
    {
      role: 'user' as const,
      content: `Subject: ${subject}\nFrom: ${from}\nDate: ${date ?? 'unknown'}\n\n${body.slice(0, BODY_CHARS)}`,
    },
  ];
  return withLlmRetry({
    // The Gmail scan's generation name: one name in Langfuse for one job,
    // and the content policy already masks it.
    name: 'groq.extractShowFromEmail',
    model: INBOUND_MODEL,
    tracedInput: messages,
    modelParameters: { response_format: 'json_object', reasoning_effort: REASONING_EFFORT },
    run: () =>
      groq().chat.completions.create({
        model: INBOUND_MODEL,
        messages,
        response_format: { type: 'json_object' },
        max_completion_tokens: MAX_OUTPUT_TOKENS,
        reasoning_effort: REASONING_EFFORT,
      }),
    schema: ticketSchema,
    retries: 3,
    // Text only, so the prompt's byte length bounds its tokens and the
    // spend reservation is not a full context window.
    maxInputTokens: promptTokenBound(messages),
    maxOutputTokens: MAX_OUTPUT_TOKENS,
  });
}

export type LlmFailure =
  /** A daily limit, the user's or the deployment's. Bounce; nothing was read. */
  | 'limit'
  /** The provider is down, rate limited or unreachable. Have the sender retry. */
  | 'retry'
  /** The model answered with something unusable. Same as finding no ticket. */
  | 'unreadable'
  /** Anything else: a request the provider refuses, or a bug. Do not retry. */
  | 'fatal';

export function classifyLlmFailure(err: unknown): LlmFailure {
  if (isDailyLimit(err)) return 'limit';
  if (
    err instanceof LlmEmptyResponseError ||
    err instanceof LlmParseError ||
    err instanceof LlmValidationError
  ) {
    return 'unreadable';
  }
  if (err instanceof LlmCallError) {
    const status = (err.underlyingCause as { status?: unknown } | null | undefined)?.status;
    const refused =
      typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
    return refused ? 'fatal' : 'retry';
  }
  return 'fatal';
}

/**
 * Thrown by the pipeline when the message should be delivered again later.
 * The endpoint answers 503, the Worker raises, and the sending server
 * retries. Nothing is recorded, so the retry is not taken for a duplicate.
 */
export class InboundRetryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InboundRetryError';
  }
}
