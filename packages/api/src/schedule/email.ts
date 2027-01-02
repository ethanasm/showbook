/** A change somebody forwarded and confirmed, put on the show it is about. */

import { and, eq } from 'drizzle-orm';
import { emailImports, shows, showSchedules, venues, type Database, type EmailMoment, type EmailUpdate } from '@showbook/db';
import { addDays, instantInZone, isTimeZone } from '@showbook/shared';
import { runForTarget } from '../cost-actor';
import { cleanTime } from '../ticket-match';
import { matchOrCreateVenue } from '../venue-matcher';
import { changeSchedule, holdShow, type NewSchedule } from './changes';
import { scheduleChangesOn, type LoadedNight } from './night';

/**
 * - `applied`: the show, or its refund deadline, changed.
 * - `already`: the show says so already, or this email was applied before.
 * - `older`: it is about a date the show no longer has.
 * - `incomplete`: it says that something changed and not to what.
 * - `over`: the show is in the past.
 * - `gone`: the show or the email isn't there.
 */
export type EmailChangeResult = 'applied' | 'already' | 'older' | 'incomplete' | 'over' | 'gone';

type ScheduleUpdate = Extract<EmailUpdate, { kind: 'change' }>;

const ZONES: [RegExp, string][] = [
  [/^(?:P[SD]?T|pacific)\b/i, 'America/Los_Angeles'],
  [/^(?:M[SD]?T|mountain)\b/i, 'America/Denver'],
  [/^(?:C[SD]?T|central)\b/i, 'America/Chicago'],
  [/^(?:E[SD]?T|eastern)\b/i, 'America/New_York'],
];

/** A deadline as an instant. One without a time lasts until the end of its day. */
export function deadlineAt({ date, time, zone }: EmailMoment, venueZone: string | null): Date | null {
  const named = ZONES.find(([words]) => words.test(zone?.trim() ?? ''))?.[1];
  const inZone = named ?? (isTimeZone(venueZone) ? venueZone : null);
  if (!inZone) return null;
  const at = cleanTime(time);
  return at ? instantInZone(date, at, inZone) : instantInZone(addDays(date, 1), '00:00', inZone);
}

/** Whether it says enough to change anything: to what, or until when a refund can be asked for. */
export const saysWhatChanged = ({ change, new_date: date, new_time: time, new_venue: venue, refund_by: refund }: ScheduleUpdate): boolean =>
  change === 'cancelled' || change === 'postponed' || Boolean(date || time || venue || refund);

/** What the email says the show is now, next to what it is. */
function scheduleFrom(update: ScheduleUpdate, { night }: LoadedNight, venueId?: string): NewSchedule | null {
  const { change, new_date: newDate, new_time: newTime } = update;
  const now = { date: night.date, time: night.time, timeZone: night.timeZone, ...(venueId && { venueId }) };
  if (change === 'cancelled') return { ...now, status: 'cancelled' };
  if (change === 'postponed' && !newDate) return { ...now, status: 'postponed' };
  if (!newDate && !newTime && !venueId) return null;
  const date = newDate ?? night.date;
  return { ...now, status: 'scheduled', date, time: newTime ?? (date === night.date ? night.time : null) };
}

/**
 * Applies a forwarded change, as the person confirmed it. `showId` is for when
 * they picked another show than the one it was matched with. Confirming twice,
 * or a second copy of the email, changes nothing more.
 */
export async function applyEmailChange(
  db: Database,
  userId: string,
  importId: string,
  { showId: picked, now = new Date() }: { showId?: string; now?: Date } = {},
): Promise<EmailChangeResult> {
  if (!scheduleChangesOn()) return 'gone';
  const [message] = await db
    .select()
    .from(emailImports)
    .where(and(eq(emailImports.id, importId), eq(emailImports.userId, userId)));
  if (message?.status === 'imported') return 'already';
  const showId = picked ?? message?.showId;
  if (!message || !showId || message.status !== 'update' || message.update?.kind !== 'change') return 'gone';
  const update = message.update;
  if (!saysWhatChanged(update)) return 'incomplete';

  const own = and(eq(shows.id, showId), eq(shows.userId, userId));
  const [at] = await db.select({ venue: venues }).from(shows).innerJoin(venues, eq(venues.id, shows.venueId)).where(own);
  if (!at) return 'gone';
  // Outside the transaction: finding a venue can ask Google or Ticketmaster.
  const named = update.change !== 'cancelled' ? update.new_venue?.trim() : undefined;
  const venueId =
    named && named.toLowerCase() !== at.venue.name.toLowerCase()
      ? (
          await runForTarget({ showId }, () =>
            matchOrCreateVenue({
              name: named,
              city: at.venue.city,
              stateRegion: at.venue.stateRegion ?? undefined,
              country: at.venue.country ?? undefined,
            }),
          )
        ).venue.id
      : undefined;

  return db.transaction(async (tx) => {
    const [waiting] = await tx
      .select({ status: emailImports.status })
      .from(emailImports)
      .where(eq(emailImports.id, importId))
      .for('update');
    if (waiting?.status !== 'update') return waiting?.status === 'imported' ? 'already' : 'gone';
    const held = await holdShow(tx, showId);
    if (!held || held.show.userId !== userId) return 'gone';
    if (held.show.state === 'past') return 'over';
    // About a date the show has left since, such as the announcement of an earlier move.
    const about = update.date;
    if (about && held.night.date && about !== held.night.date && update.new_date !== held.night.date && about !== update.new_date) return 'older';

    const to = scheduleFrom(update, held, venueId);
    const result = to && (await changeSchedule(tx, held, { to, source: 'email', checkedAt: message.receivedAt }));
    const deadline = await saveDeadline(tx, held, update);
    await tx
      .update(emailImports)
      .set({ status: 'imported', showId, update: null, resolvedAt: now })
      .where(eq(emailImports.id, importId));
    return result === 'changed' || result === 'filled' || deadline ? 'applied' : 'already';
  });
}

/** Keeps the refund deadline an email named. A reminder that was set follows a new one. */
async function saveDeadline(
  tx: Pick<Database, 'insert'>,
  { show, schedule, venue }: LoadedNight,
  { refund_by: by, link }: ScheduleUpdate,
): Promise<boolean> {
  if (!by) return false;
  const refundAt = deadlineAt(by, venue.timeZone);
  const same =
    schedule?.refundDate === by.date &&
    cleanTime(schedule.refundTime) === cleanTime(by.time) &&
    (schedule.refundAt?.getTime() ?? null) === (refundAt?.getTime() ?? null);
  if (same) return false;
  const set = {
    refundDate: by.date,
    refundTime: cleanTime(by.time),
    refundZone: by.zone,
    refundAt,
    refundUrl: link ?? schedule?.refundUrl ?? null,
    refundReplaced: Boolean(schedule?.refundDate),
  };
  await tx.insert(showSchedules).values({ showId: show.id, ...set }).onConflictDoUpdate({ target: showSchedules.showId, set });
  return true;
}
