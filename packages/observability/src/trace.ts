import { AsyncLocalStorage } from 'node:async_hooks';
import { LangfuseOtelSpanAttributes, type LangfuseSpan } from '@langfuse/tracing';
import type { Attributes } from '@opentelemetry/api';
import { getLangfuse } from './langfuse';
import { isContentMasked, maskContent, maskedErrorLabel } from './content-policy';

interface TraceContext {
  /** Who and what the trace is for. Langfuse filters by these on every observation. */
  attributes: Attributes;
  /** True when this trace's content must not reach Langfuse (see content-policy.ts). */
  masked: boolean;
  /** The trace's own observation, started by the first LLM call inside it. */
  span(): LangfuseSpan | undefined;
}

const als = new AsyncLocalStorage<TraceContext>();

export interface TraceAttrs {
  userId?: string;
  sessionId?: string;
  metadata?: Record<string, unknown>;
  tags?: string[];
}

function traceAttributes(attrs: TraceAttrs): Attributes {
  return {
    ...(attrs.userId ? { [LangfuseOtelSpanAttributes.TRACE_USER_ID]: attrs.userId } : {}),
    ...(attrs.sessionId ? { [LangfuseOtelSpanAttributes.TRACE_SESSION_ID]: attrs.sessionId } : {}),
    ...(attrs.tags?.length ? { [LangfuseOtelSpanAttributes.TRACE_TAGS]: attrs.tags } : {}),
  };
}

/** Observability must never break the caller. */
function quietly<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/**
 * Run `fn` inside a Langfuse trace. If Langfuse is not configured, runs `fn`
 * unchanged. Any `traceLLM` calls inside `fn` auto-nest under this trace.
 *
 * The trace is sent only if `fn` makes an LLM call. Every pg-boss job runs in
 * here and few use one; the rest are in the logs, and would bury the AI calls
 * and use up Langfuse's monthly allowance.
 *
 * A trace named in `content-policy.ts` (the email-extraction ones) records
 * that it ran and whether it failed, but not its output, and every generation
 * nested under it is masked too.
 */
export async function withTrace<T>(
  name: string,
  fn: () => Promise<T>,
  attrs: TraceAttrs = {},
): Promise<T> {
  const client = getLangfuse();
  if (!client) return fn();

  const outer = als.getStore();
  // Masked by its own name, or because it runs inside a masked trace: a
  // helper that opens its own trace under the Gmail scan must not unmask it.
  const masked = isContentMasked(name) || outer?.masked === true;
  const metadata = masked ? { ...attrs.metadata, contentMasked: true } : attrs.metadata;
  const attributes = { ...outer?.attributes, ...traceAttributes(attrs) };
  const startTime = new Date();
  let started = false;
  let ended = false;
  let span: LangfuseSpan | undefined;
  const ctx: TraceContext = {
    attributes,
    masked,
    span() {
      if (!started) {
        started = true;
        const parent = outer?.span();
        span = quietly(() => {
          const observation = client.startObservation(
            name,
            { metadata },
            { startTime, parentSpanContext: parent?.otelSpan.spanContext() },
          );
          observation.otelSpan.setAttributes(attributes);
          return observation;
        });
        // `fn` can finish with work still running (Promise.all rejecting), and
        // nothing else would end a span that this work starts.
        if (ended) quietly(() => span?.end());
      }
      return span;
    },
  };

  return als.run(ctx, async () => {
    try {
      const out = await fn();
      quietly(() => span?.update({ output: masked ? maskContent(out) : summarize(out) }));
      return out;
    } catch (err) {
      const message = errorText(err, masked);
      quietly(() =>
        span?.update({
          output: { error: message },
          level: 'ERROR',
          statusMessage: message,
          metadata: { errored: true },
        }),
      );
      throw err;
    } finally {
      ended = true;
      quietly(() => span?.end());
    }
  });
}

export interface TraceLLMArgs<TIn, TOut> {
  name: string;
  model: string;
  input: TIn;
  modelParameters?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  /** The LLM call. Return value is recorded as `output` and (if `usage` is on it) usage tokens. */
  run: () => Promise<TOut>;
  /** Optional extractor for usage tokens from the result (Groq/OpenAI shape `result.usage`). */
  extractUsage?: (out: TOut) => { promptTokens?: number; completionTokens?: number; totalTokens?: number } | undefined;
  /** Optional extractor for the textual output (defaults to the full result). */
  extractOutput?: (out: TOut) => unknown;
}

export async function traceLLM<TIn, TOut>(args: TraceLLMArgs<TIn, TOut>): Promise<TOut> {
  const client = getLangfuse();
  if (!client) return args.run();

  const ctx = als.getStore();
  const parent = ctx?.span();

  // Masked by its own name, or because it runs under a masked trace. Model,
  // parameters, usage (which is what Langfuse prices) and the error level
  // are still recorded; the prompt and the completion are not.
  const masked = isContentMasked(args.name) || ctx?.masked === true;
  const generation = quietly(() => {
    const observation = client.startObservation(
      args.name,
      {
        model: args.model,
        input: masked ? maskContent(args.input) : args.input,
        modelParameters: args.modelParameters as Record<string, string | number> | undefined,
        metadata: masked ? { ...args.metadata, contentMasked: true } : args.metadata,
      },
      { asType: 'generation', parentSpanContext: parent?.otelSpan.spanContext() },
    );
    if (ctx) observation.otelSpan.setAttributes(ctx.attributes);
    return observation;
  });

  try {
    const out = await args.run();
    const usage = args.extractUsage?.(out);
    const rawOutput = args.extractOutput ? args.extractOutput(out) : summarize(out);
    quietly(() =>
      generation?.update({
        output: masked ? maskContent(rawOutput) : rawOutput,
        usageDetails: usage && usageDetails(usage),
      }),
    );
    return out;
  } catch (err) {
    quietly(() => generation?.update({ level: 'ERROR', statusMessage: errorText(err, masked) }));
    throw err;
  } finally {
    quietly(() => generation?.end());
  }
}

function errorText(err: unknown, masked: boolean): string {
  if (masked) return maskedErrorLabel(err);
  return err instanceof Error ? err.message : String(err);
}

/** Langfuse's names for token counts, leaving out the ones the provider didn't report. */
function usageDetails(usage: {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}): Record<string, number> {
  return Object.fromEntries(
    Object.entries({
      input: usage.promptTokens,
      output: usage.completionTokens,
      total: usage.totalTokens,
    }).filter((entry): entry is [string, number] => entry[1] !== undefined),
  );
}

/**
 * Default usage extractor for Groq / OpenAI-shaped completion responses.
 */
export function groqUsage(result: {
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}): { promptTokens?: number; completionTokens?: number; totalTokens?: number } | undefined {
  if (!result?.usage) return undefined;
  return {
    promptTokens: result.usage.prompt_tokens,
    completionTokens: result.usage.completion_tokens,
    totalTokens: result.usage.total_tokens,
  };
}

function summarize(value: unknown): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return value.length > 4000 ? value.slice(0, 4000) + '…' : value;
  return value;
}
