/**
 * Reminders somebody set on a saved show: the day before a refund deadline its
 * seller named, and a day to check on a ticket that hasn't arrived. They go
 * out as push notifications, so nothing here runs until Apple's key is set.
 */

import { TRPCError } from '@trpc/server';
import { and, eq, exists, gt, inArray, isNotNull, lte, ne, notExists, or, sql } from 'drizzle-orm';
import {
  pushDevices,
  pushNotifications,
  shows,
  showSchedules,
  userPreferences,
  venues,
  type Database,
} from '@showbook/db';
import { child } from '@showbook/observability';
import { addDays, instantInZone, isTimeZone } from '@showbook/shared';
import { covers, getAccess } from '../access-policy';
import { accessPolicyOn } from '../billing/mode';
import { PlanRequiredError } from '../daily-limit';
import { pushConfigured } from '../push/apns';
import { queuePush } from '../push/deliver';
import { loadNights, scheduleChangesOn } from './night';

const log = child({ component: 'api.schedule' });
const HOUR = 3_600_000;
/** When a check on a delivery goes out, by the venue's clock. */
const CHECK_AT = '09:00';
/** For a venue whose zone isn't known. Shows are only followed in the US. */
const SOME_ZONE = 'America/Los_Angeles';

type Reminding = Pick<typeof showSchedules.$inferSelect, 'refundAt' | 'refundTime' | 'deliveryDate'>;

/** A day before the deadline, or noon of that day when it only names a date. */
export const refundReminderAt = ({ refundAt, refundTime }: Reminding): Date | null =>
  refundAt && new Date(refundAt.getTime() - (refundTime ? 24 : 36) * HOUR);

export function deliveryTimes({ deliveryDate }: Pick<Reminding, 'deliveryDate'>, venueZone: string | null) {
  if (!deliveryDate) return null;
  const zone = isTimeZone(venueZone) ? venueZone : SOME_ZONE;
  return { at: instantInZone(deliveryDate, CHECK_AT, zone), until: instantInZone(addDays(deliveryDate, 1), '00:00', zone) };
}

/** Whether a queued reminder is still the one its owner wants. */
export async function scheduleReminderStands(
  db: Pick<Database, 'select'>,
  showId: string,
  kind: 'refund_soon' | 'delivery_check',
  expiresAt: Date,
): Promise<boolean> {
  const [loaded] = await loadNights(db, eq(shows.id, showId));
  if (!loaded?.schedule) return false;
  const { schedule, show, night, venue } = loaded;
  if (kind === 'refund_soon') return schedule.refundReminder && schedule.refundAt?.getTime() === expiresAt.getTime();
  return (
    show.state === 'ticketed' &&
    night.status === 'scheduled' &&
    deliveryTimes(schedule, venue.timeZone)?.until.getTime() === expiresAt.getTime()
  );
}

/** Queues what is due, each once. Run it right before `deliverDuePushes`. */
export async function queueDueScheduleReminders(db: Database, now: Date = new Date(), only?: { userIds: string[] }): Promise<number> {
  if (!scheduleChangesOn()) return 0;
  const today = now.toISOString().slice(0, 10);
  const rows = await db
    .select({ userId: shows.userId, showId: shows.id, schedule: showSchedules, zone: venues.timeZone })
    .from(showSchedules)
    .innerJoin(shows, eq(shows.id, showSchedules.showId))
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .where(
      and(
        or(
          and(
            showSchedules.refundReminder,
            gt(showSchedules.refundAt, now),
            lte(showSchedules.refundAt, new Date(now.getTime() + 36 * HOUR)),
          ),
          // Both days, since the venue's may be either.
          and(inArray(showSchedules.deliveryDate, [today, addDays(today, -1)]), eq(shows.state, 'ticketed')),
        ),
        eq(shows.alertsMuted, false),
        // Somebody who can't get it now may still turn it on in time.
        exists(
          db.select({ one: sql`1` }).from(pushDevices).where(and(eq(pushDevices.userId, shows.userId), isNotNull(pushDevices.token))),
        ),
        notExists(
          db.select({ one: sql`1` }).from(userPreferences)
            .where(and(eq(userPreferences.userId, shows.userId), eq(userPreferences.pushNotifications, false))),
        ),
        only ? inArray(shows.userId, only.userIds) : undefined,
      ),
    );

  let queued = 0;
  for (const { userId, showId, schedule, zone } of rows) {
    const refundAt = schedule.refundReminder ? refundReminderAt(schedule) : null;
    const delivery = deliveryTimes(schedule, zone);
    for (const [kind, at, until] of [
      ['refund_soon', refundAt, schedule.refundAt],
      ['delivery_check', delivery?.at, delivery?.until],
    ] as const) {
      if (!at || !until || at > now || until <= now) continue;
      // The same reminder under another revision of the schedule.
      const [sent] = await db
        .select({ id: pushNotifications.id })
        .from(pushNotifications)
        .where(
          and(
            eq(pushNotifications.showId, showId),
            eq(pushNotifications.kind, kind),
            eq(pushNotifications.expiresAt, until),
            ne(pushNotifications.status, 'skipped'),
          ),
        )
        .limit(1);
      if (sent || !(await scheduleReminderStands(db, showId, kind, until))) continue;
      if (await queuePush(db, { userId, showId, kind, about: until.toISOString(), sendAt: now, expiresAt: until })) queued++;
    }
  }
  if (queued > 0) log.info({ event: 'schedule_reminders.queued', queued }, 'Refund and delivery reminders queued');
  return queued;
}

async function remindable(db: Database, userId: string, showId: string) {
  const [loaded] = await loadNights(db, and(eq(shows.id, showId), eq(shows.userId, userId)));
  if (!loaded) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  return loaded;
}

async function needPlan(db: Database, userId: string, showId: string, now: Date) {
  if (!pushConfigured()) throw new TRPCError({ code: 'NOT_FOUND', message: 'Not available' });
  if (accessPolicyOn() && !covers(await getAccess(db, userId, now), { showId })) {
    const cause = new PlanRequiredError('ai');
    throw new TRPCError({ code: 'FORBIDDEN', message: cause.message, cause });
  }
}

/** Asking to be told is a change of mind about hearing nothing. */
const unmute = (db: Database, showId: string) =>
  db.update(shows).set({ alertsMuted: false }).where(and(eq(shows.id, showId), eq(shows.alertsMuted, true)));

export async function setRefundReminder(
  db: Database,
  userId: string,
  { showId, on }: { showId: string; on: boolean },
  now: Date = new Date(),
): Promise<void> {
  const { schedule } = await remindable(db, userId, showId);
  if (on) {
    await needPlan(db, userId, showId, now);
    const at = schedule && refundReminderAt(schedule);
    if (!at) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The seller has not given a deadline' });
    if (at <= now) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The deadline is less than a day away' });
  }
  await db.update(showSchedules).set({ refundReminder: on }).where(eq(showSchedules.showId, showId));
  if (on) await unmute(db, showId);
}

/** Null takes the reminder away. */
export async function setDeliveryReminder(
  db: Database,
  userId: string,
  { showId, date }: { showId: string; date: string | null },
  now: Date = new Date(),
): Promise<void> {
  const { show, night, venue } = await remindable(db, userId, showId);
  if (date) {
    await needPlan(db, userId, showId, now);
    if (show.state !== 'ticketed' || night.status !== 'scheduled') {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Delivery reminders are for a show you have tickets to' });
    }
    if (deliveryTimes({ deliveryDate: date }, venue.timeZone)!.at <= now) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Pick a later day' });
    }
    if (show.date && date > show.date) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Pick a day before the show' });
    }
  }
  const set = { deliveryDate: date };
  await db.insert(showSchedules).values({ showId, ...set }).onConflictDoUpdate({ target: showSchedules.showId, set });
  if (date) await unmute(db, showId);
}
