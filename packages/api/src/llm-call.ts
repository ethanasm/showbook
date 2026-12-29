/**
 * `withLlmRetry` — single entry point for "call Groq, get back parsed,
 * Zod-validated JSON" across the six extraction helpers in `groq.ts`.
 *
 * Owns:
 * - `traceLLM` wrapping (Langfuse trace + Groq usage extraction)
 * - JSON parsing of the choice content
 * - Zod-schema validation
 * - 429/Retry-After retry loop — previously only `extractShowFromEmail`
 *   had this, the other five callers were silently surfacing 429s as
 *   first-attempt failures.
 * - Spend: the call's worst-case cost is reserved from the current cost
 *   actor's daily budget before the SDK call and settled to the real token
 *   cost after (`spend.ts`). Every Groq call in the repo goes through here,
 *   which is what makes the per-user daily cap cover all of them.
 *
 * Each failure mode throws a distinct Error subclass so callers can
 * decide whether to surface the failure as a thrown error, a `null`
 * return, or a default empty value without resorting to error-message
 * pattern matching.
 */

import type { z } from 'zod';
import { groqUsage, traceLLM } from '@showbook/observability';
import { reserveLlmSpend, type LlmCharge } from './spend';

// ─────────────────────────────────────────────────────────────────────
// Error taxonomy
// ─────────────────────────────────────────────────────────────────────

/** Final attempt threw (network blip, 429 retries exhausted, etc). */
export class LlmCallError extends Error {
  public readonly underlyingCause: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'LlmCallError';
    this.underlyingCause = cause;
  }
}

/** Choice content was empty / missing. */
export class LlmEmptyResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmEmptyResponseError';
  }
}

/** Choice content wasn't valid JSON. */
export class LlmParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmParseError';
  }
}

/** Parsed JSON didn't satisfy the caller's Zod schema. */
export class LlmValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmValidationError';
  }
}

// ─────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────

interface GroqLikeCompletion {
  choices: Array<{ message: { content: string | null } }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

function pickContent(result: GroqLikeCompletion): string | null {
  return result.choices[0]?.message?.content ?? null;
}

// ─────────────────────────────────────────────────────────────────────
// withLlmRetry
// ─────────────────────────────────────────────────────────────────────

export interface WithLlmRetryOptions<T> {
  /** Trace name surfaced to Langfuse, e.g. `groq.parseShowInput`. */
  name: string;
  /** Model identifier. Also passed to `traceLLM` so cost rollups
   *  match the actual call. */
  model: string;
  /** Input we want Langfuse to record. For vision calls this is the
   *  image-marker stub, never the raw bytes. */
  tracedInput: unknown;
  /** Model parameters surfaced in the trace (response_format,
   *  temperature, reasoning_effort, etc). */
  modelParameters: Record<string, unknown>;
  /** Free-form metadata for the trace. `attempt` is appended
   *  automatically so retried calls are searchable. */
  metadata?: Record<string, unknown>;
  /** The function that actually executes the Groq SDK call. */
  run: () => Promise<GroqLikeCompletion>;
  /** Zod schema the parsed JSON must satisfy. */
  schema: z.ZodSchema<T>;
  /** Maximum number of 429-induced retries. Default: 0. A 5xx answer or a
   *  connection that never opened is retried separately, up to
   *  `UNBILLED_RETRIES` times (see below). A timeout is never retried. */
  retries?: number;
  /** Give up instead of waiting longer than this for a 429's `Retry-After`. */
  maxRetryWaitMs?: number;
  /** Upper bound on this call's prompt tokens, when the caller can state
   *  one (see `promptTokenBound`). Shrinks the spend reservation from a
   *  full context window to what the prompt can actually be. */
  maxInputTokens?: number;
  /** The `max_completion_tokens` the call sends. Shrinks the spend
   *  reservation from the model's maximum completion to this. Must match
   *  what `run` passes to the SDK, or the reservation is not a bound. */
  maxOutputTokens?: number;
}

/**
 * An upper bound on the prompt tokens a text-only message list can use.
 *
 * A BPE token covers at least one byte, so the token count cannot exceed the
 * UTF-8 byte length of the content; the slack covers the chat template's
 * per-message framing and anything JSON mode adds. Deliberately loose (real
 * prompts tokenize at roughly 4 bytes per token): its job is to be an upper
 * bound for the spend reservation, not an estimate. Not valid for image
 * inputs, whose token count is unrelated to their byte size.
 */
export function promptTokenBound(messages: ReadonlyArray<{ content: string }>): number {
  let bytes = 0;
  for (const m of messages) bytes += Buffer.byteLength(m.content, 'utf8');
  return bytes + 64 * messages.length + 512;
}

/**
 * Retries for a failure Groq cannot have billed: a 5xx answer, or a
 * connection that never opened. The Groq clients are built with
 * `maxRetries: 0`, so this is the only retry there is, and every attempt
 * sits under the one worst-case reservation taken below. That is sound
 * because at most one attempt can produce a completion: an attempt is only
 * repeated after an error answer, which bills nothing.
 */
const UNBILLED_RETRIES = 2;

function errorName(err: unknown): string {
  return typeof err === 'object' && err !== null && 'name' in err
    ? String((err as { name: unknown }).name)
    : '';
}

/**
 * True when the request may have reached Groq and been billed although no
 * response came back: the client gave up waiting. Never retried, and charged
 * at the worst case.
 */
export function isLlmTimeout(err: unknown): boolean {
  const name = errorName(err);
  if (name === 'APIConnectionTimeoutError' || name === 'TimeoutError' || name === 'AbortError') {
    return true;
  }
  const cause = (err as { cause?: unknown } | null)?.cause;
  return cause !== undefined && cause !== err && isLlmTimeout(cause);
}

/** True for a failure that bills nothing and is worth another attempt. */
function isUnbilledTransient(err: unknown): boolean {
  if (isLlmTimeout(err)) return false;
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status === 'number') return status >= 500;
  return errorName(err) === 'APIConnectionError';
}

/**
 * Execute a Groq call, retrying on 429 with `Retry-After` honoured.
 * On success: returns the Zod-validated payload. On any failure:
 * throws one of the error classes above so the caller can branch on
 * type instead of error-message string-matching.
 */
export async function withLlmRetry<T>(opts: WithLlmRetryOptions<T>): Promise<T> {
  // Reserve this call's worst-case cost from whoever is paying (the signed-in
  // user, or the system allowance for jobs). Here rather than at the tRPC
  // edges because this is the funnel every Groq call passes through, so a
  // procedure cannot forget it. A refusal is a `DailyLimitError`, thrown
  // as-is so the request edge can render the daily-limit state; an unpriced
  // model raises too, before any money is spent.
  const charge: LlmCharge = await reserveLlmSpend(opts.model, {
    maxInputTokens: opts.maxInputTokens,
    maxOutputTokens: opts.maxOutputTokens,
  });

  const retries = opts.retries ?? 0;
  let lastError: unknown = null;
  let rateLimitRetries = 0;
  let unbilledRetries = 0;

  for (let attempt = 0; ; attempt++) {
    let result: GroqLikeCompletion;
    try {
      result = await traceLLM({
        name: opts.name,
        model: opts.model,
        input: opts.tracedInput,
        modelParameters: opts.modelParameters,
        metadata: { ...(opts.metadata ?? {}), attempt },
        run: opts.run,
        extractUsage: groqUsage,
        extractOutput: pickContent,
      });
    } catch (err) {
      lastError = err;
      const e = err as { status?: number; headers?: { get?: (k: string) => string | null } };
      if (e.status === 429 && rateLimitRetries < retries) {
        rateLimitRetries++;
        const retryAfter = e.headers?.get?.('retry-after');
        const waitMs = retryAfter ? Math.ceil(parseFloat(retryAfter) * 1000) : 300;
        if (waitMs <= (opts.maxRetryWaitMs ?? Infinity)) {
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
      }
      if (isUnbilledTransient(err) && unbilledRetries < UNBILLED_RETRIES) {
        unbilledRetries++;
        await new Promise((r) => setTimeout(r, 250 * unbilledRetries));
        continue;
      }
      if (isLlmTimeout(err)) {
        // The client stopped waiting, but Groq may have generated (and
        // billed) the completion. The cost is unknowable, so the whole
        // reservation stays charged. Strict on purpose: the cap is a bound
        // on the bill, and an unmetered timeout would be a hole in it.
        await charge.keepWorstCase();
      } else {
        // Groq answered with an error (or was never reached): no completion,
        // nothing billed, the reservation is returned.
        await charge.settle(null);
      }
      throw new LlmCallError(`Groq call failed (${opts.name})`, err);
    }

    // Settle to the real cost while the usage is in hand. Never throws: the
    // spend already happened, and a metering failure must not fail a
    // successful completion (it logs, and the reservation stays charged).
    // A completion with no usage block cannot be priced, so it is charged
    // at the worst case instead of zero.
    const usage = groqUsage(result);
    if (usage) await charge.settle(usage);
    else await charge.keepWorstCase();

    const content = pickContent(result);
    if (!content) {
      throw new LlmEmptyResponseError(`No response from Groq (${opts.name})`);
    }

    let raw: unknown;
    try {
      raw = JSON.parse(content);
    } catch {
      throw new LlmParseError(
        `Failed to parse Groq response as JSON: ${content.slice(0, 200)}`,
      );
    }

    const parsed = opts.schema.safeParse(raw);
    if (!parsed.success) {
      throw new LlmValidationError(
        `Groq response failed schema validation: ${parsed.error.message}`,
      );
    }
    return parsed.data;
  }

  // Unreachable: the loop either returns or throws. The fallback keeps
  // TypeScript's control-flow analysis happy without weakening the
  // function's return type.
  throw new LlmCallError(
    `withLlmRetry exhausted retries (${opts.name})`,
    lastError,
  );
}
