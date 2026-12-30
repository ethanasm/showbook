import { LangfuseSpanProcessor } from '@langfuse/otel';
import { setLangfuseTracerProvider, startObservation } from '@langfuse/tracing';
import { BasicTracerProvider, type SpanExporter } from '@opentelemetry/sdk-trace-base';

/** What the rest of this package uses of Langfuse. */
export interface LangfuseClient {
  startObservation: typeof startObservation;
  flush(): Promise<void>;
}

interface State {
  client: LangfuseClient | null;
  disabled: boolean;
}

/**
 * On `globalThis` because Next.js can load this module once per server bundle,
 * while Langfuse's SDK holds one tracer provider for the whole process. A
 * client per copy would replace each other's provider and flush the wrong one.
 */
const KEY = Symbol.for('showbook.langfuse');
const store = globalThis as typeof globalThis & { [KEY]?: State };
const state: State = (store[KEY] ??= { client: null, disabled: false });

function createClient(processor: LangfuseSpanProcessor): LangfuseClient {
  // Langfuse's own provider, not OpenTelemetry's global one, so nothing else
  // in the process (Next.js has spans of its own) is ever sent there.
  const provider = new BasicTracerProvider({ spanProcessors: [processor] });
  setLangfuseTracerProvider(provider);
  return { startObservation, flush: () => provider.forceFlush() };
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
      baseUrl: process.env.LANGFUSE_BASEURL || undefined,
    }),
  );
  return state.client;
}

export async function flushLangfuse(): Promise<void> {
  if (!state.client) return;
  try {
    await state.client.flush();
  } catch {
    // Never let observability failures break the caller.
  }
}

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
    setLangfuseTracerProvider(null);
  },
};
