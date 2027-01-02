/**
 * The free Pro pass for one show: claiming it, extending it when a ticket
 * turns up, giving it back when the show is cancelled, and its limit on what
 * AI reads for it. Access itself is worked out in `access-policy.ts` from the
 * row and the show, so nothing has to run for a pass to end.
 *
 * Every step is one statement or holds the row's lock, so two phones, a
 * repeated delivery or a job that runs twice end in the same place.
 */

import { TRPCError } from '@trpc/server';
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { performances, showPasses, showPassUses, shows, showSchedules, venues, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { addDays, formatClockTime, formatPerformanceDay, getHeadliner, getHeadlinerId, PASS_EMAILS, type PassShow } from '@showbook/shared';
import { accessPolicyOn } from './billing/mode';
import { runForTarget } from './cost-actor';
import { enqueueSetlistCorpusFill } from './job-queue';
import { lastShowDaySql } from './last-show-day';
import { resolvePerformerMbid } from './setlist-lookup';
import { passEndLabel, passEndsAt, passSchedule, type PassClock } from './show-pass-time';
import { cleanTime } from './ticket-match';
import { loadVenueNameOverrides } from './venue-names';

const log = child({ component: 'api.show_pass' });

/** What one pass may have read by AI. */
export const PASS_LIMITS = { email: PASS_EMAILS, flyer: 1 } as const;
export type PassUse = keyof typeof PASS_LIMITS;

type Tx = Pick<Database, 'select' | 'insert' | 'update' | 'delete'>;

async function loadClock(db: Pick<Database, 'select'>, userId: string, showId: string) {
  const [row] = await db
    .select({
      ticketedAt: showPasses.ticketedAt,
      lastDay: sql<string | null>`coalesce(${showPasses.lastDay}, ${lastShowDaySql()})`,
      state: shows.state,
      date: shows.date,
      venueZone: venues.timeZone,
      schedule: showSchedules,
      performance: performances,
    })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(performances, eq(performances.id, shows.performanceId))
    .leftJoin(showSchedules, eq(showSchedules.showId, shows.id))
    .leftJoin(showPasses, and(eq(showPasses.userId, shows.userId), eq(showPasses.showId, shows.id)))
    .where(and(eq(shows.id, showId), eq(shows.userId, userId)));
  return row ? { ...row, performance: passSchedule(row) } : null;
}

/** Enough to choose from. The ones soonest come first. */
const MOST_SHOWS = 200;

/**
 * The saved shows a pass could go on now, with when it would stop on each.
 * With `showId`, only that one, wherever its pass has got to. Changes nothing.
 */
export async function passShows(
  db: Database,
  userId: string,
  { showId, now = new Date() }: { showId?: string; now?: Date } = {},
): Promise<PassShow[]> {
  const lastDay = sql<string | null>`coalesce(${showPasses.lastDay}, ${lastShowDaySql()})`;
  const rows = await db
    .select({
      id: shows.id,
      date: shows.date,
      seat: shows.seat,
      startTime: sql<string | null>`${shows.sourceRefs}->>'startTime'`,
      venueId: venues.id,
      venue: venues.name,
      ticketedAt: showPasses.ticketedAt,
      // For when the pass ends: as it was when claimed. The show may have moved since.
      lastDay,
      showLastDay: lastShowDaySql(),
      state: shows.state,
      venueZone: venues.timeZone,
      schedule: showSchedules,
      performance: performances,
    })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(performances, eq(performances.id, shows.performanceId))
    .leftJoin(showSchedules, eq(showSchedules.showId, shows.id))
    .leftJoin(showPasses, and(eq(showPasses.userId, shows.userId), eq(showPasses.showId, shows.id)))
    .where(
      and(
        eq(shows.userId, userId),
        showId
          ? eq(shows.id, showId)
          : and(
              inArray(shows.state, ['watching', 'ticketed']),
              // Yesterday's may still be on somewhere. `claimPass` decides by the venue's clock.
              gte(lastShowDaySql(), addDays(now.toISOString().slice(0, 10), -2)),
            ),
      ),
    )
    .orderBy(asc(shows.date), asc(shows.id))
    .limit(MOST_SHOWS);

  const open = rows.flatMap((row) => {
    const clock: PassClock = { ...row, performance: passSchedule(row), ticketedAt: row.ticketedAt ?? (row.state === 'watching' ? null : now) };
    const endsAt = passEndsAt(clock);
    if (!showId && (!endsAt || endsAt <= now || clock.performance?.status === 'cancelled')) return [];
    return [{ row, clock }];
  });
  if (open.length === 0) return [];

  const ids = open.map(({ row }) => row.id);
  const [titled, names] = await Promise.all([
    db.query.shows.findMany({
      where: inArray(shows.id, ids),
      columns: { id: true, kind: true, productionName: true },
      with: { showPerformers: { with: { performer: true } } },
    }),
    loadVenueNameOverrides(db, userId, open.map(({ row }) => row.venueId)),
  ]);
  const thisYear = now.toISOString().slice(0, 4);
  return open.map(({ row, clock }) => {
    const show = titled.find(({ id }) => id === row.id)!;
    const first = row.date ? formatPerformanceDay(row.date, thisYear) : '';
    const last = row.date ? formatPerformanceDay(row.showLastDay, thisYear) : first;
    const day = first === last ? first : `${first} to ${last}`;
    // A ticket keeps its day when the performance moves, and then the new time isn't its time.
    const listed = row.performance?.localDate === row.date ? row.performance?.localTime : null;
    const start = first === last ? formatClockTime(cleanTime(listed ?? row.startTime)) : '';
    const ticketed = { ...clock, ticketedAt: now, state: 'ticketed' as const };
    return {
      id: row.id,
      title: getHeadliner(show),
      setlist: setlistArtist(show) !== undefined,
      day,
      detail: start || row.seat?.trim() || null,
      venue: names.get(row.venueId) ?? row.venue,
      until: passEndLabel(clock, now),
      untilWithTicket: clock.ticketedAt ? null : passEndLabel(ticketed, now),
    };
  });
}

/** Whose setlist a show's prediction is about, if it gets one. */
const setlistArtist = (show: Parameters<typeof getHeadlinerId>[0] & { kind: string }) =>
  show.kind === 'concert' || show.kind === 'festival' ? getHeadlinerId(show) : undefined;

/**
 * Looks up what the prediction needs as soon as a pass covers the show. The
 * nightly job only reads artists playing within 30 days, and a pass used on the
 * day itself would be over before it ran. Call it as the user: it is on their
 * limits. Never throws, since the pass is already used.
 */
export async function prepareSetlist(db: Database, userId: string, showId: string): Promise<void> {
  try {
    const show = await db.query.shows.findFirst({
      where: and(eq(shows.id, showId), eq(shows.userId, userId)),
      with: { showPerformers: { with: { performer: true } } },
    });
    const artist = show && show.showPerformers.find(({ performer }) => performer.id === setlistArtist(show))?.performer;
    if (!artist) return;
    const mbid = await runForTarget({ showId }, () =>
      resolvePerformerMbid({ performerId: artist.id, performerName: artist.name, existingMbid: artist.musicbrainzId }),
    );
    if (mbid) await enqueueSetlistCorpusFill(artist.id, 'predict', { userId, showId });
  } catch (err) {
    log.warn({ event: 'show_pass.setlist_failed', err, showId }, "Couldn't look up setlists for a pass");
  }
}

/**
 * Uses the account's pass on one show. Claiming the same show again succeeds,
 * so a lost reply can be retried; any other show is refused.
 */
export async function claimPass(
  db: Database,
  userId: string,
  showId: string,
  now: Date = new Date(),
): Promise<{ showId: string; endsAt: Date }> {
  const clock = await loadClock(db, userId, showId);
  if (!clock) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  const ticketedAt = clock.state === 'watching' ? null : now;
  const endsAt = passEndsAt({ ...clock, ticketedAt: clock.ticketedAt ?? ticketedAt });
  if (!endsAt) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Pick a date for this show first.' });
  if (clock.performance?.status === 'cancelled') {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'This show was cancelled.' });
  }
  if (endsAt <= now) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This show is over.' });

  const [claimed] = await db
    .insert(showPasses)
    .values({ userId, showId, claimedAt: now, lastDay: clock.lastDay, ticketedAt })
    .onConflictDoUpdate({
      target: showPasses.userId,
      set: { showId, claimedAt: now, lastDay: clock.lastDay, ticketedAt },
      setWhere: isNull(showPasses.claimedAt),
    })
    .returning();
  if (claimed) {
    const [stored] = await db.select({ showId: showPasses.showId }).from(showPasses).where(eq(showPasses.userId, userId));
    if (stored?.showId !== showId) {
      log.error({ event: 'show_pass.lost', alert: 'urgent', userId, showId }, 'A claimed pass is not in the database');
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Your pass was not used. Please try again.' });
    }
    log.info({ event: 'show_pass.claimed', userId, showId }, 'Show pass claimed');
    return { showId, endsAt };
  }
  const [held] = await db.select().from(showPasses).where(eq(showPasses.userId, userId));
  if (held?.showId === showId) return { showId, endsAt };
  log.info({ event: 'show_pass.refused', userId, reason: 'already_used' }, 'Show pass refused');
  throw new TRPCError({ code: 'CONFLICT', message: 'Your pass is already used on another show.' });
}

/**
 * Called when a show gets a ticket, by hand or from an import. Extends its
 * pass to the day after, if the pass is still running; a ticket that turns up
 * later doesn't bring it back.
 */
export async function extendPass(db: Tx, userId: string, showId: string, now: Date = new Date()): Promise<boolean> {
  if (!accessPolicyOn()) return false;
  const clock = await loadClock(db, userId, showId);
  if (!clock || clock.ticketedAt) return false;
  const watchEnd = passEndsAt(clock);
  if (watchEnd && watchEnd <= now) return false;
  const extended = await db
    .update(showPasses)
    .set({ ticketedAt: now })
    .where(
      and(
        eq(showPasses.userId, userId),
        eq(showPasses.showId, showId),
        isNotNull(showPasses.claimedAt),
        isNull(showPasses.ticketedAt),
      ),
    )
    .returning({ userId: showPasses.userId });
  return extended.length > 0;
}

/**
 * Gives the pass back after a confirmed cancellation. `cancellation` names the
 * event (a performance and its revision): the same one arriving again, even
 * after the pass was claimed for another show, changes nothing.
 */
export async function restorePass(db: Pick<Database, 'transaction'>, showId: string, cancellation: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [restored] = await tx
      .update(showPasses)
      .set({ showId: null, claimedAt: null, lastDay: null, ticketedAt: null, restoredFor: cancellation })
      .where(
        and(
          eq(showPasses.showId, showId),
          isNotNull(showPasses.claimedAt),
          sql`${showPasses.restoredFor} IS DISTINCT FROM ${cancellation}`,
        ),
      )
      .returning({ userId: showPasses.userId });
    if (!restored) return false;
    await tx.delete(showPassUses).where(eq(showPassUses.userId, restored.userId));
    log.info({ event: 'show_pass.restored', userId: restored.userId, showId }, 'Show pass given back');
    return true;
  });
}

/**
 * Counts one email or flyer against the pass before any AI reads it. The same
 * one again is admitted without counting: a repeated delivery, or a retry
 * after the provider failed. The row lock makes two at once take turns.
 */
export async function admitPassUse(
  db: Database,
  userId: string,
  showId: string,
  kind: PassUse,
  submissionKey: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [pass] = await tx
      .select({ showId: showPasses.showId })
      .from(showPasses)
      .where(and(eq(showPasses.userId, userId), isNotNull(showPasses.claimedAt)))
      .for('update');
    if (pass?.showId !== showId) return false;
    const mine = and(eq(showPassUses.userId, userId), eq(showPassUses.kind, kind));
    const [seen] = await tx
      .select({ key: showPassUses.submissionKey })
      .from(showPassUses)
      .where(and(mine, eq(showPassUses.submissionKey, submissionKey)));
    if (seen) return true;
    const [{ used } = { used: 0 }] = await tx.select({ used: count() }).from(showPassUses).where(mine);
    if (used >= PASS_LIMITS[kind]) {
      log.info({ event: 'show_pass.limit_reached', userId, kind, limit: PASS_LIMITS[kind] }, 'Show pass limit reached');
      return false;
    }
    await tx.insert(showPassUses).values({ userId, kind, submissionKey });
    return true;
  });
}
