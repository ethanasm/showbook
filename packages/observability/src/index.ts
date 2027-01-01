export { logger, child, getLogger, flushLogger, revision } from './logger';
export { getLangfuse, flushLangfuse } from './langfuse';
export { deleteOldTraces, LANGFUSE_RETENTION_DAYS } from './prune-traces';
export { withTrace, traceLLM, groqUsage } from './trace';
export type { TraceAttrs, TraceLLMArgs } from './trace';

import { closeLangfuse, flushLangfuse } from './langfuse';
import { flushLogger } from './logger';

/**
 * Flush all observability sinks (Langfuse + pino transport workers). Call at the
 * end of short-lived entry points (job handlers, scripts) so traces and tail
 * log lines aren't dropped when the process exits.
 */
export async function flushObservability(): Promise<void> {
  await Promise.all([flushLangfuse(), flushLogger()]);
}

/** The last flush before the process exits. Nothing can be traced after it. */
export async function closeObservability(): Promise<void> {
  await closeLangfuse();
  // After, so a refused last send is still logged.
  await flushLogger();
}
