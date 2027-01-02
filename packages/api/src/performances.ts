import { and, eq, performances, showPasses, shows, sql, type Database } from '@showbook/db';
import { instantInZone, isTimeZone } from '@showbook/shared';
import { changeSchedule, followsChanges, holdersOf, holdHolder, scheduleDiffers } from './schedule/changes';
import { scheduleChangesOn, type LoadedNight } from './schedule/night';
import { restorePass } from './show-pass';
import { isOnePerformance } from './show-sales';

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
  /** The source's id for the venue. It only moved when this is another one. */
  sourceVenueId?: string | null;
  /** The source's own word for it. */
  sourceStatus?: string | null;
  ticketUrl?: string | null;
  /** When the source was asked, if that wasn't just now. */
  seenAt?: Date;
}

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'transaction'>;

/**
 * Stores what a source says about one performance, found again by the source's
 * id. The row keeps its id through every change, and its revision goes up only
 * when the date, time, end or status did, so a reminder can tell whether the
 * schedule it was written for still stands.
 *
 * With `SCHEDULE_CHANGES=on`, the saved shows that are this performance follow
 * it and keep the old schedule, all in one transaction.
 */
export async function recordPerformance(db: Db, input: PerformanceInput) {
  if (!scheduleChangesOn()) return store(db, input);
  return db.transaction(async (tx) => {
    const [known] = await tx
      .select()
      .from(performances)
      .where(and(eq(performances.source, input.source), eq(performances.sourceId, input.sourceId)))
      .for('update');
    // An answer from before the one that is stored.
    if (known && input.seenAt && input.seenAt < known.lastSeenAt) return known;
    // Another id alone can be the same place.
    const venueMoved = Boolean(
      known?.sourceVenueId && input.sourceVenueId && known.sourceVenueId !== input.sourceVenueId && known.venueId !== input.venueId,
    );
    const now = { localDate: input.localDate, localTime: input.localTime ?? null, status: input.status ?? ('scheduled' as const) };
    const followers: (LoadedNight & { announce: boolean })[] = [];
    const differs = Boolean(known && (venueMoved || scheduleDiffers(known, now)));
    // One that was off already before changes were followed is told once too.
    if (known && (differs || now.status !== 'scheduled')) {
      // All of it before the new schedule is stored, while the old one can be read.
      for (const show of await holdersOf(tx, known)) {
        const held = (await followsChanges(tx, show)) && (await holdHolder(tx, show));
        if (!held) continue;
        if (differs) {
          followers.push({ ...held, announce: true });
        } else if (held.schedule?.forDate !== held.show.date && (held.show.ticketStatus !== 'cancelled' || now.status === 'cancelled')) {
          // A show tied to this performance reads it already, but was never told.
          const status = held.show.ticketStatus === 'cancelled' ? ('cancelled' as const) : ('scheduled' as const);
          followers.push({ ...held, night: { ...held.night, status }, announce: held.show.createdAt < known.lastSeenAt });
        }
      }
    }
    const row = await store(tx, input, async (stored) => {
      for (const held of followers) {
        await changeSchedule(tx, held, {
          to: {
            status: stored.status,
            date: stored.localDate,
            time: stored.localTime,
            timeZone: stored.timeZone,
            ...(venueMoved && { venueId: stored.venueId }),
          },
          source: 'seller',
          announce: held.announce,
          checkedAt: stored.lastSeenAt,
          cancellation: `${stored.id}:${stored.revision}`,
        });
      }
    });
    return row;
  });
}

async function store(db: Db, input: PerformanceInput, then?: (stored: typeof performances.$inferSelect) => Promise<void>) {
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
      sourceVenueId: input.sourceVenueId ?? null,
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
        sourceVenueId: sql`coalesce(excluded.source_venue_id, ${performances.sourceVenueId})`,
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
  await then?.(row!);
  if (row!.status === 'cancelled') {
    // Every time it is told, not only the first: a run that died in between is
    // finished by the next one, and giving back twice is refused by revision.
    const saved = await db
      .select({ id: shows.id })
      .from(showPasses)
      .innerJoin(shows, eq(shows.id, showPasses.showId))
      .innerJoin(performances, isOnePerformance())
      .where(eq(performances.id, row!.id));
    for (const show of saved) await restorePass(db, show.id, `${row!.id}:${row!.revision}`);
  }
  return row!;
}
