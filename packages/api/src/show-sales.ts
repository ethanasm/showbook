import { and, eq, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { performances, performanceSales, saleReminders, shows, type Database } from '@showbook/db';

/**
 * The performances a show can be: the one it is tied to, or those on its date
 * in the listing it was saved from. A show without a date has none yet.
 *
 * When the ingest joins single nights into a run, a saved night keeps its own
 * announcement and the performance goes to the run, which then names the
 * night's event.
 *
 * A show saved from the venue's own listing keeps that performance when
 * Ticketmaster's listing takes its place. Only Ticketmaster names sale times,
 * so its performance at the same time counts too.
 */
export const isOfShow = (): SQL => sql`(
  ${performances.id} = ${shows.performanceId}
  OR (
    ${performances.localDate} = ${shows.date}
    AND (${shows.performanceId} IS NULL OR (${performances.source} = 'ticketmaster' AND EXISTS (
      SELECT 1 FROM performances picked
      WHERE picked.id = ${shows.performanceId} AND picked.source <> 'ticketmaster'
        AND picked.venue_id = ${performances.venueId} AND picked.local_date = ${performances.localDate}
        AND coalesce(picked.local_time = ${performances.localTime}, true)
    )))
    AND EXISTS (
      SELECT 1 FROM show_announcement_links l
      JOIN announcements mine ON mine.id = l.announcement_id
      JOIN announcements listed ON listed.id = ${performances.announcementId}
      WHERE l.show_id = ${shows.id} AND (
        listed.id = mine.id
        OR (listed.source = mine.source
          AND (listed.source_event_id = mine.source_event_id OR mine.source_event_id = ANY(listed.extra_source_event_ids)))
      )
    )
  ))`;

/** A sale that is still listed, for a performance that is still on. */
export const isListed = (): SQL =>
  and(isNull(performanceSales.missingSince), ne(performances.status, 'cancelled'))!;

/** Whether somebody still wants to hear that a sale of this show opens at this time, and it still does. */
export async function reminderStands(db: Pick<Database, 'select'>, showId: string, opensAt: Date): Promise<boolean> {
  const [one] = await db
    .select({ id: saleReminders.saleId })
    .from(saleReminders)
    .innerJoin(performanceSales, eq(performanceSales.id, saleReminders.saleId))
    .innerJoin(performances, eq(performances.id, performanceSales.performanceId))
    .innerJoin(shows, and(eq(shows.id, saleReminders.showId), isOfShow()))
    .where(and(eq(saleReminders.showId, showId), eq(performanceSales.startsAt, opensAt), isListed()))
    .limit(1);
  return one !== undefined;
}
