/** Shared plumbing for the metrics readings: guarded, bounded, never retried. */

import { pgClient } from '@showbook/db';
import { child } from '@showbook/observability';

export const metricsLog = child({ component: 'app.metrics' });

/**
 * In every statement the metrics run, so they can leave themselves out of the
 * numbers. After the first keyword, because Postgres may trim a leading comment.
 */
export const METRICS_MARK = 'showbook_metrics';

const STATEMENT_TIMEOUT_MS = 3_000;
const READING_TIMEOUT_MS = 10_000;
const WARNING_INTERVAL_MS = 60 * 60_000;

let lastWarningAt = -Infinity;

export function _resetReadingWarningForTests(): void {
  lastWarningAt = -Infinity;
}

/** At most one line an hour, whatever failed. */
export function warnReadingFailed(reading: string, err: unknown): void {
  if (Date.now() - lastWarningAt < WARNING_INTERVAL_MS) return;
  lastWarningAt = Date.now();
  metricsLog.warn({ err, event: 'metrics.failed', reading }, 'A metrics reading failed');
}

/**
 * Run one reading. A failure gives `undefined`, so its fields are left out of
 * the line, and at most one warning an hour covers all of them.
 */
export async function guarded<T>(reading: string, work: () => Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`reading took over ${READING_TIMEOUT_MS} ms`)),
        READING_TIMEOUT_MS,
      );
      timer.unref();
    });
    return await Promise.race([work(), timeout]);
  } catch (err) {
    warnReadingFailed(reading, err);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** One statement with a short timeout, in UTC so `current_date` is the UTC day. */
export async function query<T>(text: string, params: string[] = []): Promise<T[]> {
  const rows = await pgClient.begin(async (tx) => {
    await tx.unsafe(
      `SELECT /* ${METRICS_MARK} */ set_config('statement_timeout', '${STATEMENT_TIMEOUT_MS}', true), set_config('timezone', 'UTC', true)`,
    );
    return tx.unsafe(text, params);
  });
  return [...rows] as T[];
}

export function round(value: number, digits = 1): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

export function toMb(bytes: number): number {
  return round(bytes / 1024 ** 2);
}

export function toGb(bytes: number): number {
  return round(bytes / 1024 ** 3);
}
