import { announcements, db } from '@showbook/db';
import { sql, type SQLWrapper } from 'drizzle-orm';
import { addDays, isShowOver } from '@showbook/shared';

export type PrunePastAnnouncementsResult = {
  announcements: number;
  performances: number;
};

/**
 * Announcements of a show somebody saved that is postponed. Its old date
 * passing means nothing, and the new one is found through the announcement.
 */
export const isWaitingForDate = (announcementId: SQLWrapper) => sql`EXISTS (
  SELECT 1 FROM show_announcement_links l
  JOIN shows s ON s.id = l.show_id AND s.state <> 'past'
  JOIN show_schedules put_off
    ON put_off.show_id = s.id AND put_off.for_date = s.date AND put_off.status = 'postponed'
  WHERE l.announcement_id = ${announcementId})`;

/**
 * Deletes announcements whose LAST night is over at the venue. These
 * are advertised events that already happened, so they have no place
 * in Discover, in any followed-venue or followed-artist feed, or in
 * region search. The orphan-prune backstop preserves announcements
 * whose headliner, support performer, or venue is followed, so past
 * announcements would otherwise pile up indefinitely.
 *
 * `showDate` is pinned to a run's FIRST night, so comparing it alone
 * deletes an in-progress multi-night run (or festival) the morning
 * after it opens — silently undoing the read-path fix that keeps
 * those runs visible (`stillUpcoming()` in the discover router).
 * `COALESCE(run_end_date, show_date)` is the run's last night, and
 * falls back to `show_date` for single-night announcements — the same
 * predicate the discover-ingest Phase 4 cleanup uses.
 *
 * Safe because:
 * - The discover queries already filter on the same window via
 *   `stillUpcoming()` (defense in depth between prune runs).
 * - `show_announcement_links.announcement_id` is ON DELETE CASCADE,
 *   so cascading drops only the link row — a user's `shows` row that
 *   was created from this announcement stays intact.
 */
export async function runPrunePastAnnouncements(now: Date = new Date()): Promise<PrunePastAnnouncementsResult> {
  const today = now.toISOString().slice(0, 10);
  const ended = await db.execute<{ id: string; last_day: string; time_zone: string | null }>(sql`
    SELECT a.id, COALESCE(a.run_end_date, a.show_date)::text AS last_day, v.time_zone
    FROM announcements a JOIN venues v ON v.id = a.venue_id
    WHERE COALESCE(a.run_end_date, a.show_date) <= ${today}::date
      AND NOT ${isWaitingForDate(sql`a.id`)}
  `);
  const over = ended
    .filter((row) => isShowOver({ lastDay: row.last_day, timeZone: row.time_zone }, now))
    // With the day it was judged by: one extended by an ingest in between is left.
    .map((row) => sql`(${row.id}::uuid, ${row.last_day}::date)`);
  const deleted = over.length
    ? await db
        .delete(announcements)
        .where(
          sql`(${announcements.id}, COALESCE(${announcements.runEndDate}, ${announcements.showDate})) IN (${sql.join(over, sql`, `)})`,
        )
        .returning({ id: announcements.id })
    : [];
  // A performance outlives its announcement while a saved show points at it.
  const performances = await db.execute(sql`
    DELETE FROM performances p
    WHERE p.local_date < ${addDays(today, -7)}::date
      AND NOT EXISTS (SELECT 1 FROM shows WHERE performance_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM announcements WHERE id = p.announcement_id)
    RETURNING p.id
  `);
  return { announcements: deleted.length, performances: performances.length };
}
