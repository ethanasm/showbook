/**
 * Records that a user was active today (UTC), for the active-user counts in
 * `users.stats` (app-metrics/usage.ts).
 */

import { userActivityDays, type Database } from '@showbook/db';
import { child } from '@showbook/observability';

const log = child({ component: 'api.user_activity' });

const RETRY_MS = 60 * 60_000;

let currentDay = '';
/** Users already written today, with when to try again if that failed. */
const seen = new Map<string, number>();
let lastWarningAt = -Infinity;

export function _resetUserActivityForTests(): void {
  currentDay = '';
  seen.clear();
  lastWarningAt = -Infinity;
}

/** Write today's row unless this process already has. Never throws. */
export async function recordUserActivity(
  db: Pick<Database, 'insert'>,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  if (day !== currentDay) {
    currentDay = day;
    seen.clear();
  }
  const retryAt = seen.get(userId);
  if (retryAt !== undefined && now.getTime() < retryAt) return;
  // Set before the write, so a burst of calls makes one insert.
  seen.set(userId, Infinity);
  try {
    await db.insert(userActivityDays).values({ userId, day }).onConflictDoNothing();
  } catch (err) {
    if (currentDay === day) seen.set(userId, now.getTime() + RETRY_MS);
    if (now.getTime() - lastWarningAt < RETRY_MS) return;
    lastWarningAt = now.getTime();
    // Not `err`: Drizzle puts the parameters, so the user id, in its message.
    const { cause, name } = err as Error & { cause?: { code?: string } };
    log.warn(
      { event: 'user_activity.failed', reason: cause?.code ?? name },
      'Recording an active day failed',
    );
  }
}

/** For the auth middleware: does not wait, and does nothing outside production. */
export function noteUserActive(db: Pick<Database, 'insert'>, userId: string): void {
  if (process.env.NODE_ENV !== 'production') return;
  void recordUserActivity(db, userId);
}
