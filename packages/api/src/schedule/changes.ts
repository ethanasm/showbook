/**
 * Changes to the date, time or place of shows people saved: postponed, moved,
 * cancelled, or in another room.
 *
 * Whether something is news is decided by the show and not by the message:
 * a source that says again what the show already says changes nothing, however
 * often it arrives. Seat, price, notes and everything else stay as they are.
 * Nothing that is merely no longer listed comes through here.
 */

import { and, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { performances, showChanges, shows, showSchedules, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { addDays } from '@showbook/shared';
import { covers, getAccess } from '../access-policy';
import { accessPolicyOn } from '../billing/mode';
import { pushConfigured } from '../push/apns';
import { queuePush } from '../push/deliver';
import { restorePass } from '../show-pass';
import { isOfShow } from '../show-sales';
import { cleanTime } from '../ticket-match';
import { loadNights, type LoadedNight, type Night } from './night';

const log = child({ component: 'api.schedule' });

/** A notification about a change is old news after this. */
const NEWS_FOR_MS = 3 * 86_400_000;

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'transaction'>;
type Performance = typeof performances.$inferSelect;

export interface NewSchedule {
  status: Night['status'];
  /** Needed for a scheduled one. Ignored for the others, which keep their date. */
  date: string | null;
  time: string | null;
  timeZone: string | null;
  /** Left out: where it was. */
  venueId?: string;
}

interface ChangeInput {
  to: NewSchedule;
  source: 'seller' | 'email';
  checkedAt: Date;
  /** Names a seller's cancellation, which gives a pass back once. */
  cancellation?: string;
}

/** A show as it is now, held until the transaction ends. */
export async function holdShow(tx: Db, showId: string): Promise<LoadedNight | null> {
  await tx.select({ id: shows.id }).from(shows).where(eq(shows.id, showId)).for('update');
  const [loaded] = await loadNights(tx, eq(shows.id, showId));
  return loaded ?? null;
}

/**
 * Puts a show on a new schedule and keeps the old one beside it. `held` is the
 * show from `holdShow` in the same transaction, from before a seller's new
 * schedule was stored.
 */
export async function changeSchedule(
  tx: Db,
  held: LoadedNight,
  { to, source, checkedAt, cancellation }: ChangeInput,
): Promise<'changed' | 'same' | 'over'> {
  const { show, night } = held;
  const showId = show.id;
  if (show.state === 'past') return 'over';
  const venueId = to.venueId ?? show.venueId;
  const time = cleanTime(to.time) ?? null;
  const on = to.status === 'scheduled';
  const date = on ? to.date : show.date;
  if (on && !date) return 'same';

  const sameDate = date === night.date;
  // A start that is published for the first time isn't a change of it.
  const sameTime = sameDate && (time === night.time || time === null || night.time === null);
  const sameNight = to.status === night.status && (!on || sameTime);
  const sameVenue = venueId === show.venueId;
  const schedule = { forDate: date, status: to.status, startTime: on ? (time ?? (sameDate ? night.time : null)) : night.time, timeZone: to.timeZone ?? night.timeZone };
  if (sameNight && (sameVenue || to.status === 'cancelled')) {
    if (time && !night.time && on) {
      await tx.update(showSchedules).set({ startTime: time }).where(and(eq(showSchedules.showId, showId), eq(showSchedules.forDate, date!)));
    }
    return 'same';
  }

  const { startTime: _old, ...refs } = (show.sourceRefs ?? {}) as Record<string, unknown>;
  const moved = on && !sameTime;
  await tx
    .update(shows)
    .set({
      date,
      venueId,
      ticketStatus: to.status === 'cancelled' ? 'cancelled' : show.ticketStatus === 'cancelled' ? null : show.ticketStatus,
      // A run or a festival keeps its length.
      ...(show.endDate && show.date && date && { endDate: addDays(show.endDate, (Date.parse(date) - Date.parse(show.date)) / 86_400_000) }),
      // The ticket's start was for the old night.
      ...(moved && show.sourceRefs !== null && { sourceRefs: refs }),
      updatedAt: new Date(),
    })
    .where(eq(shows.id, showId));
  await tx.insert(showSchedules).values({ showId, ...schedule }).onConflictDoUpdate({ target: showSchedules.showId, set: schedule });

  const passRestored =
    to.status === 'cancelled' && cancellation !== undefined && (await restorePass(tx, showId, cancellation));
  const kind = on ? (sameNight ? ('venue' as const) : ('moved' as const)) : to.status as 'postponed' | 'cancelled';
  const [change] = await tx
    .insert(showChanges)
    .values({
      showId,
      kind,
      source,
      fromStatus: night.status,
      fromDate: night.date,
      fromTime: night.time,
      fromVenueId: show.venueId,
      toDate: on ? date : null,
      toTime: on ? schedule.startTime : null,
      toVenueId: venueId,
      timeZone: schedule.timeZone,
      checkedAt,
      passRestored,
    })
    .returning({ id: showChanges.id });
  if (source === 'seller' && pushConfigured()) {
    const now = new Date();
    await queuePush(tx as Database, {
      userId: show.userId,
      showId,
      kind: to.status === 'cancelled' ? 'show_cancelled' : 'show_changed',
      about: change!.id,
      sendAt: now,
      expiresAt: new Date(now.getTime() + NEWS_FOR_MS),
    });
  }
  log.info({ event: 'show.schedule_changed', userId: show.userId, showId, kind, source }, 'A saved show changed');
  return 'changed';
}

/** What a source now says about a performance, next to what it said before. */
type Listed = Pick<Performance, 'localDate' | 'localTime' | 'status'>;

export const scheduleDiffers = (a: Listed, b: Listed): boolean =>
  a.localDate !== b.localDate || a.status !== b.status || cleanTime(a.localTime) !== cleanTime(b.localTime);

/**
 * The saved shows that are this performance, as it is stored now. Ask before
 * storing what changed: a show from a listing is found by its date.
 *
 * A show from a listing doesn't say which performance it is. When another one
 * on that date could be it, such as a matinee or the plain tickets next to a
 * VIP package, it is left out: nobody should hear that the wrong one moved.
 */
export async function holdersOf(tx: Db, known: Pick<Performance, 'id' | 'localTime'>): Promise<{ id: string; userId: string; venueId: string }[]> {
  const rows = await tx
    .select({
      id: shows.id,
      userId: shows.userId,
      venueId: shows.venueId,
      performanceId: shows.performanceId,
      kind: shows.kind,
      time: sql<string | null>`coalesce(
        (select start_time::text from show_schedules s where s.show_id = ${shows.id} and s.for_date = ${shows.date}),
        ${shows.sourceRefs}->>'startTime')`,
    })
    .from(shows)
    .innerJoin(performances, and(eq(performances.id, known.id), isOfShow()))
    .where(ne(shows.state, 'past'));
  const holders = [];
  for (const { performanceId, kind, time, ...show } of rows) {
    if (performanceId === null) {
      // A day pass and a weekend are the same listing.
      if (kind === 'festival') continue;
      const own = cleanTime(time);
      const listed = cleanTime(known.localTime);
      if (own && listed && own !== listed) continue;
      const others = await tx
        .select({ localTime: performances.localTime })
        .from(performances)
        .innerJoin(shows, and(eq(shows.id, show.id), isOfShow()))
        .where(and(ne(performances.id, known.id), eq(performances.status, 'scheduled')));
      if (others.some(({ localTime }) => !own || !cleanTime(localTime) || cleanTime(localTime) === own)) continue;
    }
    holders.push(show);
  }
  return holders;
}

/** Whether changes are followed for this show. Always, until plans are switched on. */
export async function followsChanges(tx: Db, show: { id: string; userId: string; venueId: string }): Promise<boolean> {
  return !accessPolicyOn() || covers(await getAccess(tx, show.userId), { showId: show.id });
}

/** The newest change of a show that its owner hasn't acknowledged. */
export async function unseenChange(db: Pick<Database, 'select'>, showId: string) {
  const [change] = await db
    .select()
    .from(showChanges)
    .where(and(eq(showChanges.showId, showId), isNull(showChanges.seenAt)))
    .orderBy(sql`${showChanges.createdAt} desc`)
    .limit(1);
  return change ?? null;
}

export async function acknowledgeChanges(db: Pick<Database, 'update'>, showId: string, upTo: string): Promise<void> {
  await db
    .update(showChanges)
    .set({ seenAt: new Date() })
    .where(
      and(
        eq(showChanges.showId, showId),
        isNull(showChanges.seenAt),
        // Not one that arrived while this one was on the screen.
        or(
          eq(showChanges.id, upTo),
          sql`${showChanges.createdAt} <= (select created_at from show_changes where id = ${upTo} and show_id = ${showId})`,
        ),
      ),
    );
}
