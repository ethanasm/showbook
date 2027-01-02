import { and, eq, sql } from 'drizzle-orm';
import { performances, shows, showSchedules, type Database } from '@showbook/db';
import { scheduleChangesOn } from './night';

/**
 * A saved show that waits for a new date (`awaitsDate`, for many at once). It
 * keeps its old date, and must not be counted or listed by it: nobody was
 * there that night.
 */
export const isPutOff = () =>
  scheduleChangesOn()
    ? sql<boolean>`(${shows.state} <> 'past' and ${shows.ticketStatus} is distinct from 'cancelled' and coalesce(
        (select s.status from ${showSchedules} s where s.show_id = ${shows.id} and s.for_date = ${shows.date}),
        (select p.status from ${performances} p where p.id = ${shows.performanceId} and p.local_date = ${shows.date}),
        'scheduled') = 'postponed')`
    : sql<boolean>`false`;

/** Lists show these with no date yet, in place of the one that is off. */
export async function withoutOldDates<T extends { id: string; date: string | null }>(
  db: Pick<Database, 'select'>,
  userId: string,
  rows: T[],
): Promise<T[]> {
  if (!scheduleChangesOn() || rows.length === 0) return rows;
  const putOff = await db.select({ id: shows.id }).from(shows).where(and(eq(shows.userId, userId), isPutOff()));
  const ids = new Set(putOff.map((show) => show.id));
  return ids.size === 0 ? rows : rows.map((row) => (ids.has(row.id) ? { ...row, date: null, endDate: null } : row));
}
