import { LangfuseSpanProcessor } from '@langfuse/otel';
import { setLangfuseTracerProvider, startObservation } from '@langfuse/tracing';
import { setGlobalErrorHandler } from '@opentelemetry/core';
import { BasicTracerProvider, type SpanExporter } from '@opentelemetry/sdk-trace-base';
import { logger } from './logger';

/** What the rest of this package uses of Langfuse. */
export interface LangfuseClient {
  startObservation: typeof startObservation;
  flush(): Promise<void>;
  /** Send everything, waiting for sends already under way. Nothing can be traced after it. */
  close(): Promise<void>;
}

interface State {
  client: LangfuseClient | null;
  disabled: boolean;
  /** When a failed send was last logged. */
  failureLoggedAt?: number;
}

/**
 * On `globalThis` because Next.js can load this module once per server bundle,
 * while Langfuse's SDK holds one tracer provider for the whole process. A
 * client per copy would replace each other's provider and flush the wrong one.
 */
const KEY = Symbol.for('showbook.langfuse');
const store = globalThis as typeof globalThis & { [KEY]?: State };
const state: State = (store[KEY] ??= { client: null, disabled: false });

const FAILURE_LOG_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Without this a refused send is silent: nothing arrived for six weeks after
 * Langfuse removed the endpoint our old SDK used. The error's text and data are
 * left out because they can quote what was sent.
 */
function reportFailure(err: unknown): void {
  const now = Date.now();
  if (state.failureLoggedAt !== undefined && now - state.failureLoggedAt < FAILURE_LOG_INTERVAL_MS) return;
  state.failureLoggedAt = now;
  // A flush rejects with a list, one error per processor.
  const { name, code } = ((Array.isArray(err) ? err[0] : err) ?? {}) as { name?: string; code?: string | number };
  logger.warn(
    {
      event: 'langfuse.export_failed',
      // `status` is a number in every other event, and a network error's code is text.
      ...(typeof code === 'number' ? { reason: name, status: code } : { reason: code ?? name ?? 'unknown' }),
    },
    'Langfuse did not accept traces',
  );
}

function createClient(processor: LangfuseSpanProcessor): LangfuseClient {
  // Langfuse's own provider, not OpenTelemetry's global one, so nothing else
  // in the process (Next.js has spans of its own) is ever sent there.
  const provider = new BasicTracerProvider({ spanProcessors: [processor] });
  setLangfuseTracerProvider(provider);
  // Sends on the batch timer have no caller, so their errors only surface here.
  setGlobalErrorHandler(reportFailure);
  return { startObservation, flush: () => provider.forceFlush(), close: () => provider.shutdown() };
}

export function getLangfuse(): LangfuseClient | null {
  if (state.disabled) return null;
  if (state.client) return state.client;

  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;
  if (!publicKey || !secretKey) {
    state.disabled = true;
    return null;
  }

  state.client = createClient(
    new LangfuseSpanProcessor({
      publicKey,
      secretKey,
      baseUrl: process.env.LANGFUSE_BASEURL?.replace(/\/+$/, '') || undefined,
    }),
  );
  return state.client;
}

async function quietly(send: (client: LangfuseClient) => Promise<void>): Promise<void> {
  if (!state.client) return;
  try {
    await send(state.client);
  } catch (err) {
    // Never let observability failures break the caller.
    reportFailure(err);
  }
}

export const flushLangfuse = (): Promise<void> => quietly((client) => client.flush());

/** For process exit: unlike a flush, it also waits for a send already under way. */
export const closeLangfuse = (): Promise<void> => quietly((client) => client.close());

export const __test = {
  /** Trace through the real SDK into `exporter` instead of the network. */
  exportTo(exporter: SpanExporter): void {
    state.client = createClient(
      new LangfuseSpanProcessor({
        publicKey: 'pk-lf-test',
        secretKey: 'sk-lf-test',
        exporter,
        exportMode: 'immediate',
      }),
    );
    state.disabled = false;
  },
  set(client: LangfuseClient | null): void {
    state.client = client;
    state.disabled = client == null;
  },
  reset(): void {
    state.client = null;
    state.disabled = false;
    state.failureLoggedAt = undefined;
    setLangfuseTracerProvider(null);
  },
};
