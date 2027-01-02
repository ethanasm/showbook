/**
 * Where somebody is, by the clock their phone or browser sends with each
 * request. The daily email and quiet hours go by it.
 */

import { ne, or, isNull } from 'drizzle-orm';
import { userPreferences, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { isTimeZone } from '@showbook/shared';
import { showAlertsOn } from './show-alerts';

const log = child({ component: 'api.time_zone' });

/** What this process wrote last, so that it writes only when somebody moved. */
const known = new Map<string, string>();

export async function rememberTimeZone(db: Database, userId: string, timeZone: string): Promise<void> {
  if (known.get(userId) === timeZone) return;
  known.set(userId, timeZone);
  try {
    await db
      .insert(userPreferences)
      .values({ userId, timeZone })
      .onConflictDoUpdate({
        target: userPreferences.userId,
        set: { timeZone },
        setWhere: or(isNull(userPreferences.timeZone), ne(userPreferences.timeZone, timeZone)),
      });
  } catch (err) {
    known.delete(userId);
    // Not `err`: Drizzle puts the parameters, so the user id, in its message.
    log.warn({ event: 'time_zone.failed', reason: (err as { cause?: { code?: string } }).cause?.code ?? (err as Error).name }, 'A time zone could not be saved');
  }
}

/** For the auth middleware: doesn't wait, and does nothing until the alerts are on. */
export function noteTimeZone(db: Database, userId: string, timeZone: string | null | undefined): void {
  if (showAlertsOn() && isTimeZone(timeZone)) void rememberTimeZone(db, userId, timeZone);
}
