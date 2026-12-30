/**
 * What a failed write means for the outbox: send it again, keep it until
 * something changes, or give up because the server said no.
 */

import { isDemoReadOnly } from '@showbook/shared';
import { getDailyLimit } from './daily-limit';

export interface ClassifiedError {
  status: number;
  /** True for network errors and 5xx — safe to retry. */
  transient: boolean;
  message: string;
}

/**
 * Retryable non-5xx statuses — kept in lockstep with
 * `RETRYABLE_HTTP_STATUSES` in `lib/trpc-retry.ts` so the replay loop
 * and the query retry policy agree on what "transient" means (a 429'd
 * queued write should back off and retry here exactly like a 429'd
 * query does there).
 */
const RETRYABLE_REPLAY_STATUSES = new Set([408, 425, 429]);

/**
 * A per-user daily limit is also a 429, but it stays refused until the
 * reset (the next UTC midnight), so backing off and retrying inside the
 * replay loop only burns attempts. It classifies as non-transient: the
 * row stays queued and gets one attempt per later replay (foreground,
 * reconnect) until the limit has reset.
 */
export function classifyError(err: unknown): ClassifiedError {
  const e = err as {
    data?: { httpStatus?: number };
    status?: number;
    cause?: { status?: number };
    message?: string;
  } | null | undefined;
  const status =
    e?.data?.httpStatus ??
    e?.status ??
    e?.cause?.status ??
    0;
  // Status 0 = network error (no response at all). Treat as transient.
  const transient =
    getDailyLimit(err) === null &&
    (status === 0 || status >= 500 || RETRYABLE_REPLAY_STATUSES.has(status));
  const message = err instanceof Error ? err.message : String((e?.message ?? err) ?? 'unknown');
  return { status, transient, message };
}

/** The server turned the write down, and would again. */
export function isTerminal(err: unknown): boolean {
  if (isDemoReadOnly(err)) return true;
  const { status, transient } = classifyError(err);
  // 401 is an expired session: the write goes out after the next sign-in.
  return !transient && status !== 401 && getDailyLimit(err) === null;
}

/**
 * Whether a write that just failed should wait in the outbox, with the user
 * told it is saved. Not for a 500 or a daily limit: the server is there and
 * something is wrong, so the user is told and nothing is queued.
 */
export function shouldQueue(err: unknown): boolean {
  if (isDemoReadOnly(err)) return false;
  const { status, transient } = classifyError(err);
  return status === 401 || (transient && status !== 500);
}

/**
 * On post-replay paths and offline mutations that move the server to a state
 * the user already wants, the server typically returns 404 (target row gone)
 * or 409 (already there). For follow/unfollow, region remove and show delete these
 * are end-state matches, not failures — swallow them so the queued row drops
 * cleanly. Other 4xx (e.g. addRegion 400 "max 5 regions") still surface.
 */
export async function swallowAlreadyInState<T>(call: () => Promise<T>): Promise<T | { success: true }> {
  try {
    return await call();
  } catch (err) {
    const { status } = classifyError(err);
    if (status === 404 || status === 409) return { success: true };
    throw err;
  }
}
