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
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { performances, showPasses, showPassUses, shows, showSchedules, venues, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { addDays, formatClockTime, formatPerformanceDay, getHeadliner, getHeadlinerId, PASS_EMAILS, type PassShow, type PassTicket } from '@showbook/shared';
import { accessPolicyOn } from './billing/mode';
import { runForTarget } from './cost-actor';
import { usedPassBefore } from './used-passes';
import { enqueueSetlistCorpusFill } from './job-queue';
import { lastShowDaySql } from './last-show-day';
import { resolvePerformerMbid } from './setlist-lookup';
import { placesOf } from './show-clock';
import { passEndLabel, passEndsAt, passSchedule, zoneName, zoneOf, type PassClock } from './show-pass-time';
import { isOnePerformance } from './show-sales';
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
      date: shows.date,
      state: shows.state,
      venueZone: venues.timeZone,
      schedule: showSchedules,
      performance: performances,
    })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(performances, isOnePerformance())
    .leftJoin(showSchedules, eq(showSchedules.showId, shows.id))
    .leftJoin(showPasses, and(eq(showPasses.userId, shows.userId), eq(showPasses.showId, shows.id)))
    .where(and(eq(shows.id, showId), eq(shows.userId, userId)));
  return row ? { ...row, performance: passSchedule(row) } : null;
}

/** Enough to choose from. The ones soonest come first. */
const MOST_SHOWS = 200;

/**
 * The saved shows a pass could go on now, with when it would stop on each; with
 * `date`, those of that day. With `showId`, only that one, wherever its pass
 * has got to, and then it can't say whether another looks the same. Changes
 * nothing.
 */
/** Whether the start in `sourceRefs` was typed by the owner (`confirmStart`). */
const typedStart = () => sql<boolean>`coalesce(${shows.sourceRefs}->>'startTimeTyped' = 'true', false)`;

export async function passShows(
  db: Database,
  userId: string,
  { showId, date, now = new Date() }: { showId?: string; date?: string; now?: Date } = {},
): Promise<PassShow[]> {
  const lastDay = sql<string | null>`coalesce(${showPasses.lastDay}, ${lastShowDaySql()})`;
  const rows = await db
    .select({
      id: shows.id,
      date: shows.date,
      seat: shows.seat,
      startTime: sql<string | null>`${shows.sourceRefs}->>'startTime'`,
      typed: typedStart(),
      note: shows.notes,
      venueId: venues.id,
      venue: venues.name,
      city: venues.city,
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
    .leftJoin(performances, isOnePerformance())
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
              ...(date ? [eq(shows.date, date)] : []),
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
  const [titled, names, places] = await Promise.all([
    db.query.shows.findMany({
      where: inArray(shows.id, ids),
      columns: { id: true, kind: true, productionName: true },
      with: { showPerformers: { with: { performer: true } } },
    }),
    loadVenueNameOverrides(db, userId, open.map(({ row }) => row.venueId)),
    placesOf(db, ids),
  ]);
  const found = open.map(({ row, clock }): PassShow => {
    const show = titled.find(({ id }) => id === row.id)!;
    const last = row.date ? row.showLastDay : null;
    const many = last !== null && last !== row.date;
    const day = [
      ...(many ? [formatPerformanceDay(row.date!, last.slice(0, 4))] : []),
      ...(last ? [formatPerformanceDay(last, '')] : []),
    ].join(' to ');
    // A ticket keeps its day when the performance moves, and then the new time isn't its time.
    const changed = row.schedule?.forDate === row.date ? row.schedule?.startTime : null;
    const listed = changed ?? (row.performance?.localDate === row.date ? row.performance?.localTime : null);
    const time = many ? null : cleanTime(listed ?? row.startTime);
    const zone = time && row.date && zoneName(zoneOf(clock), new Date(`${row.date}T${time}:00Z`), 'shortGeneric');
    const city = row.city.trim();
    return {
      id: row.id,
      title: getHeadliner(show),
      setlist: setlistArtist(show) !== undefined,
      day,
      start: time ? [formatClockTime(time), zone].filter(Boolean).join(' ') : null,
      seat: row.seat?.trim() || null,
      place: [places.get(row.id)?.name ?? names.get(row.venueId) ?? row.venue, city === 'Unknown' ? null : city].filter(Boolean).join(' · '),
      lookalike: false,
      typed: time !== null && !listed && row.typed,
      note: row.note?.trim() || null,
      until: passEndLabel(clock),
      ticketed: clock.ticketedAt !== null,
    };
  });
  return found.map((show) => ({ ...show, lookalike: lookalikes(show, found).length > 0 }));
}

/**
 * The others nobody could tell from this one. Two with the same known start, or
 * the same festival days, are the same performance saved twice: either is right.
 */
function lookalikes(show: PassShow, all: readonly PassShow[]): PassShow[] {
  if (show.start || show.day.includes(' to ')) return [];
  const words = ({ title, day, seat, place }: PassShow) => JSON.stringify([title, day, seat, place]).toLowerCase();
  return all.filter((each) => each.id !== show.id && !each.start && words(each) === words(show));
}

/**
 * One of several tickets that look the same, or one whose start was typed
 * here before and may be wrong. Null when there is nothing to confirm.
 */
export async function lookAtTicket(
  db: Database,
  userId: string,
  showId: string,
  now: Date = new Date(),
): Promise<PassTicket | null> {
  const [row] = await db
    .select({ date: shows.date, startTime: sql<string | null>`${shows.sourceRefs}->>'startTime'`, venueZone: venues.timeZone, performance: performances })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(performances, isOnePerformance())
    .where(and(eq(shows.id, showId), eq(shows.userId, userId)));
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  const sameDay = row.date ? await passShows(db, userId, { date: row.date, now }) : [];
  const show = sameDay.find(({ id }) => id === showId);
  if (!show || !(show.lookalike || show.typed)) return null;
  // Round and round, so that each of three can be reached.
  const same = sameDay.filter((each) => each === show || lookalikes(show, [each]).length > 0);
  return {
    show,
    zone: zoneName(zoneOf(row), new Date(`${row.date}T12:00:00Z`), 'longGeneric'),
    time: show.typed ? cleanTime(row.startTime) : null,
    other: same.length > 1 ? same[(same.indexOf(show) + 1) % same.length]!.id : null,
  };
}

/**
 * Saves the start the owner read on a ticket, where a ticket import would have
 * put it, and marks it as typed so that it can be corrected. Refused where a
 * listed performance or an import already gave the start.
 * Leaves the pass alone, and doesn't move when it would end.
 */
export async function confirmStart(db: Database, userId: string, showId: string, time: string): Promise<void> {
  const [changed] = await db
    .update(shows)
    .set({
      sourceRefs: sql`(case when jsonb_typeof(${shows.sourceRefs}) = 'object' then ${shows.sourceRefs} else '{}'::jsonb end) || jsonb_build_object('startTime', ${time}::text, 'startTimeTyped', true)`,
      updatedAt: new Date(),
    })
    .where(and(eq(shows.id, showId), eq(shows.userId, userId), isNotNull(shows.date), sql`not exists (
      select 1 from ${performances} where ${isOnePerformance()} and ${performances.localDate} = ${shows.date} and ${performances.localTime} is not null
    )`, or(typedStart(), sql`coalesce(${shows.sourceRefs}->>'startTime', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]'`)))
    .returning({ id: shows.id });
  if (!changed) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
}

/** How many emails the running pass has read. */
export async function passEmails(db: Pick<Database, 'select'>, userId: string): Promise<number> {
  const [row] = await db
    .select({ used: count() })
    .from(showPassUses)
    .where(and(eq(showPassUses.userId, userId), eq(showPassUses.kind, 'email')));
  return row?.used ?? 0;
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
  // The app asks for the start first. This is for an older app, or one that hasn't noticed.
  const [held] = await db.select().from(showPasses).where(eq(showPasses.userId, userId));
  const sameDay = held?.claimedAt || !clock.date ? [] : await passShows(db, userId, { date: clock.date, now });
  if (sameDay.find(({ id }) => id === showId)?.lookalike) {
    log.info({ event: 'show_pass.refused', userId, reason: 'lookalike' }, 'Show pass refused');
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'You saved two tickets with the same details. Confirm the start time on one of them first.',
    });
  }

  if (!held?.claimedAt && (await usedPassBefore(db, userId))) {
    log.info({ event: 'show_pass.refused', userId, reason: 'earlier_account' }, 'Show pass refused');
    throw new TRPCError({ code: 'CONFLICT', message: 'You already used your free pass on an account you deleted.' });
  }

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
  const [holder] = await db.select().from(showPasses).where(eq(showPasses.userId, userId));
  if (holder?.showId === showId) return { showId, endsAt };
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

/** Whether `admitPassUse` would say yes, without using anything. */
export async function passUseLeft(db: Database, userId: string, kind: PassUse, submissionKey: string): Promise<boolean> {
  const uses = await db
    .select({ key: showPassUses.submissionKey })
    .from(showPassUses)
    .where(and(eq(showPassUses.userId, userId), eq(showPassUses.kind, kind)));
  return uses.length < PASS_LIMITS[kind] || uses.some((use) => use.key === submissionKey);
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
