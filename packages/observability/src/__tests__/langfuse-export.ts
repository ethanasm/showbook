/** Runs the real Langfuse SDK and keeps what it would have sent. */
import { InMemorySpanExporter, type ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { flushLangfuse, __test } from '../langfuse';

export interface Sent {
  name: string;
  type: unknown;
  id: string;
  parentId?: string;
  traceId: string;
  startTime: number;
  userId?: unknown;
  sessionId?: unknown;
  tags?: unknown;
  model?: unknown;
  modelParameters?: unknown;
  input?: unknown;
  output?: unknown;
  usage?: unknown;
  metadata?: Record<string, unknown>;
  level?: unknown;
  statusMessage?: unknown;
}

const PREFIX = 'langfuse.observation.';

function decode(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function read(span: ReadableSpan): Sent {
  const get = (key: string) => decode(span.attributes[PREFIX + key]);
  const metadata = Object.entries(span.attributes)
    .filter(([key]) => key.startsWith(`${PREFIX}metadata.`))
    .map(([key, value]) => [key.slice(`${PREFIX}metadata.`.length), decode(value)]);
  return {
    name: span.name,
    type: get('type'),
    id: span.spanContext().spanId,
    parentId: span.parentSpanContext?.spanId,
    traceId: span.spanContext().traceId,
    startTime: span.startTime[0] * 1000 + span.startTime[1] / 1e6,
    userId: span.attributes['user.id'],
    sessionId: span.attributes['session.id'],
    tags: span.attributes['langfuse.trace.tags'],
    model: get('model.name'),
    modelParameters: get('model.parameters'),
    input: get('input'),
    output: get('output'),
    usage: get('usage_details'),
    metadata: metadata.length ? Object.fromEntries(metadata) : undefined,
    level: get('level'),
    statusMessage: get('status_message'),
  };
}

export function captureLangfuse() {
  const exporter = new InMemorySpanExporter();
  __test.exportTo(exporter);
  const sent = async (): Promise<Sent[]> => {
    await flushLangfuse();
    return exporter.getFinishedSpans().map(read);
  };
  return {
    sent,
    async named(name: string): Promise<Sent> {
      const all = await sent();
      const found = all.find((s) => s.name === name);
      if (!found) throw new Error(`${name} not sent; got ${all.map((s) => s.name).join(', ') || 'nothing'}`);
      return found;
    },
    /** Every attribute of every span as text, to prove something is in none of them. */
    async text(): Promise<string> {
      await flushLangfuse();
      return JSON.stringify(
        exporter.getFinishedSpans().map((s) => [s.name, s.attributes, s.events, s.status]),
      );
    },
  };
}
