/**
 * Database, memory and user numbers for the shared "Apps overview" dashboard.
 *
 * The event and field names are the same in Vacation Price Tracker and the
 * dashboard reads both, so change them together.
 *
 * It runs on plain timers rather than pg-boss jobs, so it keeps reporting when
 * the job queue is what broke, and it must never hurt the app: each reading is
 * guarded on its own (reading.ts), and a round that is still running when the
 * next is due is not doubled up.
 */

import { DatabaseMetrics } from './database';
import { warnReadingFailed } from './reading';
import { logSystemStats } from './system';
import { logFeatureUsage, logUserStats } from './usage';
import { SystemWarnings } from './warnings';

const STATS_INTERVAL_MS = 5 * 60_000;
const USAGE_INTERVAL_MS = 60 * 60_000;

/** Only where logs ship to Axiom: the e2e stack also runs in production mode. */
export function appMetricsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' && Boolean(env.AXIOM_TOKEN && env.AXIOM_DATASET);
}

/** A round has no time limit of its own: each of its readings has one. */
async function guardedRound(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (err) {
    warnReadingFailed('round', err);
  }
}

/** Run now and then every `ms`, skipping a turn while the last one runs. */
export function every(ms: number, work: () => Promise<void>): () => void {
  let running = false;
  const turn = () => {
    if (running) return;
    running = true;
    void guardedRound(work).finally(() => {
      running = false;
    });
  };
  turn();
  const timer = setInterval(turn, ms);
  timer.unref();
  return () => clearInterval(timer);
}

let stopRunning: (() => void) | null = null;

/** Start the timers once per process. Returns how to stop them. */
export function startAppMetrics(env: NodeJS.ProcessEnv = process.env): () => void {
  if (!appMetricsEnabled(env)) return () => {};
  if (stopRunning) return stopRunning;
  const warnings = new SystemWarnings();
  const database = new DatabaseMetrics(warnings);
  const stops = [
    every(STATS_INTERVAL_MS, async () => {
      await logSystemStats(warnings);
      await database.logStats();
    }),
    every(USAGE_INTERVAL_MS, async () => {
      await logUserStats();
      await logFeatureUsage();
      await database.logSlowQueries();
    }),
  ];
  stopRunning = () => {
    stops.forEach((stop) => stop());
    stopRunning = null;
  };
  return stopRunning;
}
