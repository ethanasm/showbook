/**
 * Reminders for ticket sales somebody picked on a show they watch. Part of
 * push notifications, so nothing here runs until Apple's key is set.
 */

import { TRPCError } from '@trpc/server';
import { and, asc, eq, exists, gt, inArray, isNotNull, lte, notExists, sql } from 'drizzle-orm';
import {
  performances,
  performanceSales,
  pushDevices,
  pushNotifications,
  saleReminders,
  shows,
  userPreferences,
  type Database,
} from '@showbook/db';
import { child } from '@showbook/observability';
import { covers, getAccess, type Access } from './access-policy';
import { accessPolicyOn } from './billing/mode';
import { PlanRequiredError } from './daily-limit';
import { queuePush } from './push/deliver';
import { isListed, isOfShow } from './show-sales';

const log = child({ component: 'api.sale_reminders' });

/** How long before a sale opens its reminder goes out. */
export const REMIND_AHEAD_MS = 60 * 60_000;

/** A run queues no more than this, so that what is waiting to be sent gets its turn. The next minute has the rest. */
const MAX_PER_RUN = 200;

export interface SaleOfShow {
  id: string;
  kind: 'public' | 'presale';
  name: string | null;
  /** Null: listed without a time. */
  startsAt: Date | null;
  endsAt: Date | null;
  state: 'unknown' | 'upcoming' | 'open' | 'ended';
  /** The start of the performance it is for, by the venue's clock. */
  localTime: string | null;
  timeZone: string | null;
  url: string | null;
  reminder: boolean;
}

function stateOf({ startsAt, endsAt }: { startsAt: Date | null; endsAt: Date | null }, now: Date): SaleOfShow['state'] {
  if (endsAt && endsAt <= now) return 'ended';
  if (!startsAt) return 'unknown';
  return startsAt > now ? 'upcoming' : 'open';
}

async function ownShow(db: Database, userId: string, showId: string) {
  const [show] = await db
    .select({ state: shows.state })
    .from(shows)
    .where(and(eq(shows.id, showId), eq(shows.userId, userId)));
  if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  return show;
}

/**
 * The sales of a show, each with the ids of all its rows: a VIP package is
 * listed as an event of its own, usually with the same sales as the plain
 * tickets.
 */
async function groupedSales(db: Database, showId: string, now: Date): Promise<{ sale: SaleOfShow; ids: string[] }[]> {
  const rows = await db
    .select({ sale: performanceSales, performance: performances, remindedAt: saleReminders.createdAt })
    .from(performanceSales)
    .innerJoin(performances, eq(performances.id, performanceSales.performanceId))
    .innerJoin(shows, and(eq(shows.id, showId), isOfShow()))
    .leftJoin(saleReminders, and(eq(saleReminders.saleId, performanceSales.id), eq(saleReminders.showId, showId)))
    .where(isListed())
    .orderBy(performanceSales.startsAt, performanceSales.id);

  const groups = new Map<string, { sale: SaleOfShow; ids: string[] }>();
  for (const { sale, performance, remindedAt } of rows) {
    const key = JSON.stringify([performance.localTime, sale.kind, sale.name?.toLowerCase(), sale.startsAt]);
    const same = groups.get(key);
    if (same) {
      same.ids.push(sale.id);
      same.sale.reminder ||= remindedAt !== null;
      continue;
    }
    groups.set(key, {
      ids: [sale.id],
      sale: {
        id: sale.id,
        kind: sale.kind,
        name: sale.name,
        startsAt: sale.startsAt,
        endsAt: sale.endsAt,
        state: stateOf(sale, now),
        localTime: performance.localTime,
        timeZone: performance.timeZone,
        url: sale.url ?? performance.ticketUrl,
        reminder: remindedAt !== null,
      },
    });
  }
  return [...groups.values()];
}

/** The published sales of a show, the first to open first. Says nothing about whether tickets are left. */
export async function salesOfShow(db: Database, userId: string, showId: string, now: Date = new Date()): Promise<SaleOfShow[]> {
  await ownShow(db, userId, showId);
  return (await groupedSales(db, showId, now)).map(({ sale }) => sale);
}

/** Turns the reminder for one sale on or off. Asking twice changes nothing. */
export async function setSaleReminder(
  db: Database,
  userId: string,
  { showId, saleId, on }: { showId: string; saleId: string; on: boolean },
  now: Date = new Date(),
): Promise<void> {
  const show = await ownShow(db, userId, showId);
  const group = (await groupedSales(db, showId, now)).find(({ ids }) => ids.includes(saleId));
  if (!on) {
    await db
      .delete(saleReminders)
      .where(and(eq(saleReminders.showId, showId), inArray(saleReminders.saleId, group?.ids ?? [saleId])));
    return;
  }
  if (show.state !== 'watching') {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Sale reminders are for shows you are watching' });
  }
  if (accessPolicyOn() && !covers(await getAccess(db, userId, now), { showId })) {
    const cause = new PlanRequiredError('ai');
    throw new TRPCError({ code: 'FORBIDDEN', message: cause.message, cause });
  }
  const sale = group?.sale;
  if (!sale) throw new TRPCError({ code: 'NOT_FOUND', message: 'This sale is no longer listed' });
  if (sale.state !== 'upcoming' && sale.state !== 'unknown') {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'This sale has already opened' });
  }
  await db.insert(saleReminders).values({ showId, saleId }).onConflictDoNothing();
}

/**
 * Queues the reminders of sales that open within the hour, each once. It reads
 * the sale as it is now and queues only when it is due, so one that moved, was
 * taken down, or whose show was bought or changed to another night isn't
 * announced. Run it right before `deliverDuePushes`.
 *
 * Nothing is queued for somebody who can't get it right now: a notification
 * that was skipped can't be queued again, and they may still turn it on in time.
 */
export async function queueDueSaleReminders(
  db: Database,
  now: Date = new Date(),
  only?: { userIds: string[] },
): Promise<number> {
  const due = await db
    .selectDistinct({ userId: shows.userId, showId: shows.id, startsAt: performanceSales.startsAt })
    .from(saleReminders)
    .innerJoin(performanceSales, eq(performanceSales.id, saleReminders.saleId))
    .innerJoin(performances, eq(performances.id, performanceSales.performanceId))
    .innerJoin(shows, and(eq(shows.id, saleReminders.showId), isOfShow()))
    .where(
      and(
        isNotNull(performanceSales.startsAt),
        gt(performanceSales.startsAt, now),
        lte(performanceSales.startsAt, new Date(now.getTime() + REMIND_AHEAD_MS)),
        isListed(),
        eq(shows.state, 'watching'),
        exists(
          db.select({ one: sql`1` }).from(pushDevices)
            .where(and(eq(pushDevices.userId, shows.userId), isNotNull(pushDevices.token))),
        ),
        notExists(
          db.select({ one: sql`1` }).from(userPreferences)
            .where(and(eq(userPreferences.userId, shows.userId), eq(userPreferences.pushNotifications, false))),
        ),
        // The rest of its dedupe key: a show that was tied to a performance,
        // or whose performance changed, gets a new one.
        notExists(
          db.select({ one: sql`1` }).from(pushNotifications).where(
            and(
              eq(pushNotifications.showId, shows.id),
              eq(pushNotifications.kind, 'sale_soon'),
              eq(pushNotifications.expiresAt, performanceSales.startsAt),
              sql`${pushNotifications.performanceId} IS NOT DISTINCT FROM ${shows.performanceId}`,
              sql`(${shows.performanceId} IS NULL OR ${pushNotifications.performanceRevision} = ${performances.revision})`,
            ),
          ),
        ),
        only ? inArray(shows.userId, only.userIds) : undefined,
      ),
    )
    .orderBy(asc(performanceSales.startsAt), asc(shows.id));

  const plans = new Map<string, Access>();
  const inPlan = async (userId: string, showId: string) => {
    if (!accessPolicyOn()) return true;
    const access = plans.get(userId) ?? (await getAccess(db, userId, now));
    plans.set(userId, access);
    return covers(access, { showId });
  };
  let queued = 0;
  for (const { userId, showId, startsAt } of due) {
    if (queued >= MAX_PER_RUN) break;
    if (!(await inPlan(userId, showId))) continue;
    // About the time and not the sale: two presales that open together are one reminder.
    const isNew = await queuePush(db, {
      userId, showId, kind: 'sale_soon', about: startsAt!.toISOString(), sendAt: now, expiresAt: startsAt!,
    });
    if (isNew) queued++;
  }
  if (queued > 0) log.info({ event: 'sale_reminders.queued', queued }, 'Sale reminders queued');
  return queued;
}
