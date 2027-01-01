import { eq, performances, shows, sql, type Database } from '@showbook/db';
import { instantInZone, isTimeZone } from '@showbook/shared';
import { restorePass } from './show-pass';

export interface PerformanceInput {
  source: string;
  /** The source's own id, different for a matinee and that evening's show. */
  sourceId: string;
  venueId: string;
  announcementId?: string | null;
  /** The day at the venue, YYYY-MM-DD. */
  localDate: string;
  /** HH:MM at the venue, if published. Leave it out rather than guess. */
  localTime?: string | null;
  timeZone?: string | null;
  endsAt?: Date | null;
  status?: 'scheduled' | 'postponed' | 'cancelled';
  /** The source's own word for it. */
  sourceStatus?: string | null;
  ticketUrl?: string | null;
  /** When the source was asked, if that wasn't just now. */
  seenAt?: Date;
}

/**
 * Stores what a source says about one performance, found again by the source's
 * id. The row keeps its id through every change, and its revision goes up only
 * when the date, time, end or status did, so a reminder can tell whether the
 * schedule it was written for still stands.
 */
export async function recordPerformance(db: Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'transaction'>, input: PerformanceInput) {
  const timeZone = isTimeZone(input.timeZone) ? input.timeZone : null;
  const localTime = input.localTime ?? null;
  const schedule = {
    localDate: input.localDate,
    localTime,
    timeZone,
    startsAt: localTime && timeZone ? instantInZone(input.localDate, localTime, timeZone) : null,
    endsAt: input.endsAt ?? null,
    status: input.status ?? ('scheduled' as const),
  };
  const [row] = await db
    .insert(performances)
    .values({
      ...schedule,
      source: input.source,
      sourceId: input.sourceId,
      venueId: input.venueId,
      announcementId: input.announcementId ?? null,
      sourceStatus: input.sourceStatus ?? null,
      ticketUrl: input.ticketUrl ?? null,
      firstSeenAt: input.seenAt,
      lastSeenAt: input.seenAt,
    })
    .onConflictDoUpdate({
      target: [performances.source, performances.sourceId],
      set: {
        ...schedule,
        venueId: input.venueId,
        announcementId: sql`coalesce(excluded.announcement_id, ${performances.announcementId})`,
        sourceStatus: sql`excluded.source_status`,
        ticketUrl: sql`coalesce(excluded.ticket_url, ${performances.ticketUrl})`,
        lastSeenAt: sql`excluded.last_seen_at`,
        revision: sql`${performances.revision} + case when
          (${performances.localDate}, ${performances.localTime}, ${performances.startsAt}, ${performances.endsAt}, ${performances.status})
          is distinct from
          (excluded.local_date, excluded.local_time, excluded.starts_at, excluded.ends_at, excluded.status)
          then 1 else 0 end`,
      },
    })
    .returning();
  if (row!.status === 'cancelled') {
    // Every time it is told, not only the first: a run that died in between is
    // finished by the next one, and giving back twice is refused by revision.
    const saved = await db.select({ id: shows.id }).from(shows).where(eq(shows.performanceId, row!.id));
    for (const show of saved) await restorePass(db, show.id, `${row!.id}:${row!.revision}`);
  }
  return row!;
}
