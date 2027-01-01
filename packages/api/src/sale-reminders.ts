/**
 * Reminders for ticket sales somebody picked on a show they watch. Part of
 * push notifications, so nothing here runs until Apple's key is set.
 */

import { TRPCError } from '@trpc/server';
import { and, eq, gt, isNotNull, isNull, lte, ne, sql, inArray, type SQL } from 'drizzle-orm';
import { performances, performanceSales, saleReminders, shows, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { covers, getAccess } from './access-policy';
import { accessPolicyOn } from './billing/mode';
import { queuePush } from './push/deliver';

const log = child({ component: 'api.sale_reminders' });

/** How long before a sale opens its reminder goes out. */
export const REMIND_AHEAD_MS = 60 * 60_000;

/**
 * The performances a show can be: the one it is tied to, or those on its date
 * in the listing it was saved from. A show without a date has none yet.
 */
const isOfShow = (): SQL => sql`(
  ${performances.id} = ${shows.performanceId}
  OR (
    ${shows.performanceId} IS NULL
    AND ${performances.localDate} = ${shows.date}
    AND EXISTS (
      SELECT 1 FROM show_announcement_links l
      WHERE l.show_id = ${shows.id} AND l.announcement_id = ${performances.announcementId}
    )
  ))`;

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

/** The published sales of a show, the first to open first. Says nothing about whether tickets are left. */
export async function salesOfShow(db: Database, userId: string, showId: string, now: Date = new Date()): Promise<SaleOfShow[]> {
  await ownShow(db, userId, showId);
  const rows = await db
    .select({ sale: performanceSales, performance: performances, remindedAt: saleReminders.createdAt })
    .from(performanceSales)
    .innerJoin(performances, eq(performances.id, performanceSales.performanceId))
    .innerJoin(shows, and(eq(shows.id, showId), isOfShow()))
    .leftJoin(saleReminders, and(eq(saleReminders.saleId, performanceSales.id), eq(saleReminders.showId, showId)))
    .where(and(isNull(performanceSales.missingSince), ne(performances.status, 'cancelled')))
    .orderBy(performanceSales.startsAt, performanceSales.id);

  // A VIP package is listed as an event of its own, usually with the same
  // sales as the plain tickets.
  const sales = new Map<string, SaleOfShow>();
  for (const { sale, performance, remindedAt } of rows) {
    const key = JSON.stringify([performance.localTime, sale.kind, sale.name?.toLowerCase(), sale.startsAt]);
    const same = sales.get(key);
    if (same) {
      // The one with the reminder, so that it can be taken off again.
      if (remindedAt && !same.reminder) Object.assign(same, { id: sale.id, reminder: true });
      continue;
    }
    sales.set(key, {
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
    });
  }
  return [...sales.values()];
}

/** Turns the reminder for one sale on or off. Asking twice changes nothing. */
export async function setSaleReminder(
  db: Database,
  userId: string,
  { showId, saleId, on }: { showId: string; saleId: string; on: boolean },
  now: Date = new Date(),
): Promise<void> {
  const show = await ownShow(db, userId, showId);
  if (!on) {
    await db.delete(saleReminders).where(and(eq(saleReminders.showId, showId), eq(saleReminders.saleId, saleId)));
    return;
  }
  if (show.state !== 'watching') throw new TRPCError({ code: 'BAD_REQUEST', message: 'You already have tickets to this show' });
  if (accessPolicyOn() && !covers(await getAccess(db, userId, now), { showId })) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Sale reminders are part of Showbook Pro' });
  }
  const sale = (await salesOfShow(db, userId, showId, now)).find((s) => s.id === saleId);
  if (!sale) throw new TRPCError({ code: 'NOT_FOUND', message: 'This sale is no longer listed' });
  if (sale.state !== 'upcoming' && sale.state !== 'unknown') {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'This sale has already opened' });
  }
  await db.insert(saleReminders).values({ showId, saleId }).onConflictDoNothing();
}

/**
 * Queues the reminders of sales that open within the hour. It reads the sale
 * as it is now and queues only when it is due, so one that moved, was taken
 * down, or whose show was bought or changed to another night never leaves an
 * old reminder behind. Run it right before `deliverDuePushes`.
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
        isNull(performanceSales.missingSince),
        ne(performances.status, 'cancelled'),
        eq(shows.state, 'watching'),
        only ? inArray(shows.userId, only.userIds) : undefined,
      ),
    );
  let queued = 0;
  for (const { userId, showId, startsAt } of due) {
    // About the time and not the sale: two presales that open together are one reminder.
    const isNew = await queuePush(db, {
      userId, showId, kind: 'sale_soon', about: startsAt!.toISOString(), sendAt: now, expiresAt: startsAt!,
    });
    if (isNew) queued++;
  }
  if (queued > 0) log.info({ event: 'sale_reminders.queued', queued }, 'Sale reminders queued');
  return queued;
}
