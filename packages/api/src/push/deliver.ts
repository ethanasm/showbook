/**
 * Notifications about a show: queued when there is news, checked again and
 * sent when they are due.
 *
 * The queue is a table and not a job each, because the same news queued twice
 * has to be one notification, and because a show that moves has to be able to
 * make the old one stale. `push/deliver` runs every minute while push is set
 * up. Two runs at once, or one that dies half-way, send at most one: each phone
 * is claimed first, and Apple shows two with the same collapse id as one.
 *
 * Nothing makes a sound in somebody's quiet hours: news waits for the morning,
 * and what would be too late by then arrives silently.
 *
 * What a locked phone shows never names the show, the venue, an artist or a seat.
 */

import { and, asc, eq, exists, inArray, isNotNull, lt, lte, notExists, or, sql, type SQL } from 'drizzle-orm';
import {
  announcements,
  performances,
  pushDeliveries,
  pushDevices,
  pushNotifications,
  showNotices,
  shows,
  userPreferences,
  venues,
  type Database,
} from '@showbook/db';
import { child } from '@showbook/observability';
import { todayInTimeZone } from '@showbook/shared';
import { covers, getAccess } from '../access-policy';
import { showAlertsOn } from '../show-alerts';
import { accessPolicyOn } from '../billing/mode';
import { changeStands } from '../schedule/changes';
import { scheduleReminderStands } from '../schedule/reminders';
import { reminderStands } from '../show-sales';
import type { PushMessage, PushResult } from './apns';
import { quietSpan, type QuietHours } from './quiet-hours';

const log = child({ component: 'api.push' });

export type PushKind = (typeof pushNotifications.$inferSelect)['kind'];

const WORDS: Record<PushKind, { title: string; body: string }> = {
  sale_soon: { title: 'Tickets go on sale soon', body: 'For a show you’re watching. Open Showbook for the details.' },
  show_changed: { title: 'A show changed', body: 'One of your shows has a new date or time. Open Showbook to see it.' },
  show_cancelled: { title: 'A show was cancelled', body: 'Open Showbook to see which one.' },
  refund_soon: { title: 'A refund deadline is close', body: 'For one of your shows. Open Showbook for the details.' },
  delivery_check: { title: 'Check on your tickets', body: 'You asked to be reminded about a delivery. Open Showbook to see it.' },
  notice: { title: 'New for you', body: 'Something you follow has a new date. Open Showbook to see it.' },
  notices: { title: 'New for you', body: 'Artists and venues you follow have new dates. Open Showbook to see them.' },
};

const MAX_ATTEMPTS = 5;
const CLAIM_MS = 2 * 60_000;
const BATCH = 200;
/** Under the job's five minutes, so a run always ends by itself. */
const RUN_MS = 3 * 60_000;

export interface QueueInput {
  userId: string;
  showId: string;
  kind: Exclude<PushKind, 'notice' | 'notices'>;
  /** What the news is about, such as a sale's id. The schedule's revision is added to it. */
  about: string;
  sendAt: Date;
  /** For `sale_soon`, when the sale opens. */
  expiresAt: Date;
}

/** Queues one. The same news again changes nothing and returns false. */
export async function queuePush(db: Database, input: QueueInput): Promise<boolean> {
  const { about, ...row } = input;
  const [show] = await db
    .select({ performanceId: performances.id, revision: performances.revision })
    .from(shows)
    .leftJoin(performances, eq(performances.id, shows.performanceId))
    .where(and(eq(shows.id, input.showId), eq(shows.userId, input.userId)));
  if (!show) return false;
  const queued = await db
    .insert(pushNotifications)
    .values({
      ...row,
      performanceId: show.performanceId,
      performanceRevision: show.revision,
      dedupeKey: [input.kind, input.showId, about, show.revision ?? 0].join(':'),
    })
    .onConflictDoUpdate({
      target: [pushNotifications.userId, pushNotifications.dedupeKey],
      set: { status: 'pending', reason: null, finishedAt: null, sendAt: input.sendAt, expiresAt: input.expiresAt },
      // A reminder that was taken away before it went out, and then set again.
      setWhere: and(
        eq(pushNotifications.status, 'skipped'),
        inArray(pushNotifications.kind, ['refund_soon', 'delivery_check']),
        inArray(pushNotifications.reason, ['superseded', 'muted', 'opted_out']),
      ),
    })
    .returning({ id: pushNotifications.id });
  return queued.length > 0;
}

/** As long as it is news. Quiet hours can hold it back until the morning. */
const NOTICE_FOR_MS = 24 * 3_600_000;

/** Queues one for each notice, or one for all of them together when `noticeIds` is null. How many were new. */
export async function queueNoticePush(db: Pick<Database, 'insert'>, userId: string, noticeIds: string[] | null, now: Date = new Date()): Promise<number> {
  const row = { userId, sendAt: now, expiresAt: new Date(now.getTime() + NOTICE_FOR_MS) };
  const queued = await db
    .insert(pushNotifications)
    .values(
      noticeIds
        ? noticeIds.map((noticeId) => ({ ...row, noticeId, kind: 'notice' as const, dedupeKey: `notice:${noticeId}` }))
        : [{ ...row, kind: 'notices' as const, dedupeKey: `notices:${now.toISOString().slice(0, 10)}` }],
    )
    .onConflictDoNothing()
    .returning({ id: pushNotifications.id });
  return queued.length;
}

type Due = typeof pushNotifications.$inferSelect;

/** What decides about a queued notification, read when it is due. */
async function readCurrent(db: Database, due: Due) {
  const [current] = await db
    .select({
      state: shows.state,
      date: shows.date,
      ticketStatus: shows.ticketStatus,
      muted: shows.alertsMuted,
      wants: userPreferences.pushNotifications,
      performance: performances,
      start: userPreferences.quietStart,
      end: userPreferences.quietEnd,
      timeZone: userPreferences.timeZone,
      venueZone: venues.timeZone,
    })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(performances, eq(performances.id, shows.performanceId))
    .leftJoin(userPreferences, eq(userPreferences.userId, shows.userId))
    .where(and(eq(shows.id, due.showId!), eq(shows.userId, due.userId)));
  return current;
}

/** The same for a notice, which is about something they haven't saved. */
async function readForNotice(db: Database, { userId, noticeId }: Due) {
  const [wants] = await db
    .select({
      push: userPreferences.pushNotifications, follows: userPreferences.followAlerts, seen: userPreferences.seenArtistAlerts,
      start: userPreferences.quietStart, end: userPreferences.quietEnd, timeZone: userPreferences.timeZone,
    })
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId));
  const [about] = noticeId
    ? await db
        .select({ reasons: showNotices.reasons, lastDate: showNotices.lastDate, dates: showNotices.dates, status: performances.status, listing: announcements.onSaleStatus, venueZone: venues.timeZone })
        .from(showNotices)
        .innerJoin(venues, eq(venues.id, showNotices.venueId))
        .leftJoin(performances, eq(performances.id, showNotices.performanceId))
        .leftJoin(announcements, eq(announcements.id, showNotices.announcementId))
        .where(eq(showNotices.id, noticeId))
    : [];
  return { wants, about };
}

async function noticeStaleBecause(
  db: Database, due: Due, { wants, about }: Awaited<ReturnType<typeof readForNotice>>, now: Date,
): Promise<string | null> {
  if (due.expiresAt <= now) return 'expired';
  if (!showAlertsOn()) return 'switched_off';
  const follows = wants?.follows ?? true;
  // One about several notices isn't about any of them, so either is enough.
  const seen = wants?.seen && (!due.noticeId || about?.reasons.includes('seen'));
  if (wants?.push === false || (!follows && !seen)) return 'opted_out';
  if (about && about.lastDate < todayInTimeZone(about.venueZone ?? 'America/Los_Angeles', now)) return 'show_over';
  // With more nights, the others are still news when the first is called off.
  if (about?.listing === 'cancelled' || (about?.dates.length === 1 && about.status && about.status !== 'scheduled')) return 'superseded';
  if (accessPolicyOn() && (await getAccess(db, due.userId, now)).tier !== 'pro') return 'not_in_plan';
  return null;
}

type Current = NonNullable<Awaited<ReturnType<typeof readCurrent>>>;

const quietHours = ({ start, end, timeZone, venueZone }: Partial<Pick<Current, 'start' | 'end' | 'timeZone' | 'venueZone'>>): QuietHours => ({
  start: start ?? '22:00', end: end ?? '08:00', timeZone: timeZone ?? venueZone ?? null,
});

/** Why a queued notification shouldn't go out after all, or null to send it. */
async function staleBecause(db: Database, due: Due, current: Current | undefined, now: Date): Promise<string | null> {
  if (due.expiresAt <= now) return 'expired';
  if (!current) return 'show_over';
  if (current.wants === false) return 'opted_out';
  if (current.muted) return 'muted';
  // These follow what the person set and not the listing. A refund can be due
  // after a cancelled show's night, and after its pass was given back.
  if (due.kind === 'refund_soon' || due.kind === 'delivery_check') {
    return (await scheduleReminderStands(db, due.showId!, due.kind, due.expiresAt)) ? null : 'superseded';
  }
  if (current.state === 'past') return 'show_over';
  if (due.kind === 'show_changed' || due.kind === 'show_cancelled') {
    // `show_changed:<show>:<change>:<revision>`. The listing can say more since, such as when it ends.
    if (!(await changeStands(db, due.showId!, due.dedupeKey.split(':')[2]!, current.date))) return 'superseded';
  } else {
    // Another performance was picked, or its schedule moved since.
    if ((current.performance?.id ?? null) !== due.performanceId) return 'superseded';
    if (due.performanceRevision !== (current.performance?.revision ?? null)) return 'superseded';
    // A show that isn't tied to the seller's performance says so itself.
    if (current.performance?.status === 'cancelled' || current.ticketStatus === 'cancelled') return 'superseded';
  }
  // A ticket in hand makes its sale old news.
  if (due.kind === 'sale_soon' && current.state !== 'watching') return 'has_ticket';
  // Moved, taken down or turned off since, such as between two tries.
  if (due.kind === 'sale_soon' && !(await reminderStands(db, due.showId!, due.expiresAt))) return 'superseded';
  if (accessPolicyOn()) {
    const access = await getAccess(db, due.userId, now);
    // The cancellation itself gives a pass back, and its owner has to hear why.
    if (due.kind !== 'show_cancelled' && !covers(access, { showId: due.showId! })) return 'not_in_plan';
  }
  return null;
}

const KEEP_MS = 30 * 86_400_000;

/** What was sent a month ago is of no use to anybody. */
export async function forgetOldPushes(db: Database, now: Date = new Date()): Promise<void> {
  await db.delete(pushNotifications).where(lt(pushNotifications.finishedAt, new Date(now.getTime() - KEEP_MS)));
}

export interface DeliverySummary {
  due: number;
  accepted: number;
  retry: number;
  failed: number;
  skipped: number;
  /** How many of each reason, Apple's or ours. */
  reasons: Record<string, number>;
}

export async function deliverDuePushes(
  db: Database,
  send: (message: PushMessage) => Promise<PushResult>,
  /** Read again for each phone: a claim has to be as old as it says. */
  clock: () => Date = () => new Date(),
  /** For tests, which share a database. */
  only?: { userIds: string[] },
): Promise<DeliverySummary> {
  const summary: DeliverySummary = { due: 0, accepted: 0, retry: 0, failed: 0, skipped: 0, reasons: {} };
  const because = (reason: string) => (summary.reasons[reason] = (summary.reasons[reason] ?? 0) + 1);
  const startedAt = clock();
  const outOfTime = () => clock().getTime() - startedAt.getTime() > RUN_MS;
  const open = inArray(pushDeliveries.status, ['sending', 'retry']);
  const phoneOf = (which: SQL | undefined) =>
    db.select({ one: sql`1` }).from(pushDeliveries).where(and(eq(pushDeliveries.notificationId, pushNotifications.id), open, which));
  const due = await db
    .select()
    .from(pushNotifications)
    .where(
      and(
        eq(pushNotifications.status, 'pending'),
        lte(pushNotifications.sendAt, startedAt),
        // Left out while it only waits for its next try, so an outage's
        // backlog can't crowd out newer news.
        or(notExists(phoneOf(undefined)), exists(phoneOf(lte(pushDeliveries.nextAttemptAt, startedAt)))),
        only && inArray(pushNotifications.userId, only.userIds),
      ),
    )
    .orderBy(asc(pushNotifications.sendAt))
    .limit(BATCH);

  for (const notification of due) {
    if (outOfTime()) break;
    summary.due++;
    const finish = (status: 'done' | 'skipped', reason: string | null) =>
      db
        .update(pushNotifications)
        .set({ status, reason, finishedAt: clock() })
        .where(and(eq(pushNotifications.id, notification.id), eq(pushNotifications.status, 'pending')));
    let stale: string | null;
    let hours: QuietHours;
    if (notification.kind === 'notice' || notification.kind === 'notices') {
      const read = await readForNotice(db, notification);
      stale = await noticeStaleBecause(db, notification, read, clock());
      hours = quietHours({ ...read.wants, venueZone: read.about?.venueZone });
    } else {
      const current = await readCurrent(db, notification);
      stale = await staleBecause(db, notification, current, clock());
      hours = quietHours(current ?? {});
    }
    if (stale) {
      await finish('skipped', stale);
      summary.skipped++;
      because(stale);
      continue;
    }

    const quiet = quietSpan(clock(), hours);
    // A sale's reminder was timed around them already, so it doesn't wait.
    if (quiet && notification.kind !== 'sale_soon' && quiet.until < notification.expiresAt) {
      await db.update(pushNotifications).set({ sendAt: quiet.until }).where(eq(pushNotifications.id, notification.id));
      because('quiet_hours');
      continue;
    }

    const devices = await db
      .select({ id: pushDevices.id })
      .from(pushDevices)
      .where(and(eq(pushDevices.userId, notification.userId), isNotNull(pushDevices.token)));
    if (devices.length === 0) {
      await finish('skipped', 'no_device');
      summary.skipped++;
      because('no_device');
      continue;
    }

    for (const { id: deviceId } of devices) {
      if (outOfTime()) break;
      const now = clock();
      const mine = and(eq(pushDeliveries.notificationId, notification.id), eq(pushDeliveries.deviceId, deviceId));
      const [claim] = await db
        .insert(pushDeliveries)
        .values({
          notificationId: notification.id, deviceId, status: 'sending', nextAttemptAt: new Date(now.getTime() + CLAIM_MS),
        })
        .onConflictDoUpdate({
          target: [pushDeliveries.notificationId, pushDeliveries.deviceId],
          set: {
            status: 'sending',
            attempts: sql`${pushDeliveries.attempts} + 1`,
            nextAttemptAt: new Date(now.getTime() + CLAIM_MS),
            updatedAt: now,
          },
          setWhere: and(
            inArray(pushDeliveries.status, ['sending', 'retry']),
            lte(pushDeliveries.nextAttemptAt, now),
          ),
        })
        .returning({ attempts: pushDeliveries.attempts });
      if (!claim) continue;

      // Read after the claim: the address can have changed, or the phone can
      // have gone to somebody else, since the list above.
      const [device] = await db
        .select({ token: pushDevices.token, sandbox: pushDevices.sandbox })
        .from(pushDevices)
        .where(and(eq(pushDevices.id, deviceId), eq(pushDevices.userId, notification.userId)));
      const settle = (status: 'accepted' | 'failed' | 'retry', reason: string | null, waitMs = 0) => {
        const at = clock();
        return db
          .update(pushDeliveries)
          .set({ status, reason, nextAttemptAt: new Date(at.getTime() + waitMs), updatedAt: at })
          // Not if the claim ran out and another run has the phone now.
          .where(and(mine, eq(pushDeliveries.attempts, claim.attempts)));
      };
      if (!device?.token) {
        await settle('failed', 'revoked');
        summary.failed++;
        because('revoked');
        continue;
      }

      const result = await send({
        token: device.token,
        sandbox: device.sandbox,
        // The newest news about a show takes the place of the last.
        collapseId: notification.showId ?? notification.id,
        expiresAt: notification.expiresAt,
        payload: {
          aps: {
            alert: WORDS[notification.kind],
            // What can't wait for the morning comes without a sound or a lit screen.
            ...(quiet ? { 'interruption-level': 'passive' as const } : { sound: 'default' as const }),
          },
          // Not shown. The app asks the server for it as whoever is signed in.
          url: notification.showId ? `/show/${notification.showId}`
            : notification.noticeId ? `/notice/${notification.noticeId}` : '/discover?tab=new',
        },
      });
      if (result.kind === 'accepted') {
        await settle('accepted', null);
        summary.accepted++;
        continue;
      }
      because(result.reason);
      if (result.kind === 'gone') {
        // Unless the app registered a new one while we were asking.
        await db
          .update(pushDevices)
          .set({ token: null, updatedAt: now })
          .where(and(eq(pushDevices.id, deviceId), eq(pushDevices.token, device.token)));
      }
      if (result.kind === 'retry' && claim.attempts < MAX_ATTEMPTS) {
        await settle('retry', result.reason, 60_000 * 2 ** (claim.attempts - 1));
        summary.retry++;
      } else {
        await settle('failed', result.reason);
        summary.failed++;
      }
    }

    const [left] = await db
      .select({ id: pushDeliveries.deviceId })
      .from(pushDeliveries)
      .where(
        and(eq(pushDeliveries.notificationId, notification.id), open),
      )
      .limit(1);
    if (!left && !outOfTime()) await finish('done', null);
  }

  if (summary.due > 0) {
    const ourFault = ['InvalidProviderToken', 'ExpiredProviderToken', 'MissingProviderToken'].some((r) => summary.reasons[r]);
    log[ourFault ? 'error' : 'info'](
      { event: 'push.delivery', ...summary, reasons: JSON.stringify(summary.reasons), ...(ourFault && { alert: 'action' }) },
      ourFault ? 'Apple refuses our push key' : 'Push notifications handled',
    );
  }
  return summary;
}
