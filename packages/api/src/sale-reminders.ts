/**
 * Reminders for ticket sales somebody picked on a show they watch. Part of
 * push notifications, so nothing here runs until Apple's key is set.
 */

import { TRPCError } from '@trpc/server';
import { and, asc, eq, exists, gt, inArray, isNotNull, isNull, lt, lte, notExists, or, sql } from 'drizzle-orm';
import {
  performances,
  performanceSales,
  pushDevices,
  pushNotifications,
  saleReminders,
  shows,
  userPreferences,
  venues,
  type Database,
} from '@showbook/db';
import { child } from '@showbook/observability';
import { isOwnProgram, REMIND_BEFORE_DEFAULT, type RemindBefore } from '@showbook/shared';
import { covers, getAccess, type Access } from './access-policy';
import { accessPolicyOn } from './billing/mode';
import { PlanRequiredError } from './daily-limit';
import { pushConfigured } from './push/apns';
import { queuePush } from './push/deliver';
import { reminderIsDue } from './push/quiet-hours';
import { isListed, isOfShow } from './show-sales';

const log = child({ component: 'api.sale_reminders' });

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
  /** The time it was set for before, for a while after it changed. */
  movedFrom: Date | null;
  /** Named like a program they say they belong to. Only the issuer knows. */
  ownProgram: boolean;
  reminder: boolean;
  /** How long before the sale the reminder is set for. */
  minutesBefore: number | null;
}

/** What the sale card on a saved show says. */
export interface ShowSales {
  sales: SaleOfShow[];
  /** The one to lead with: what opens next, or else what is open or still without a time. */
  nextId: string | null;
  /** When its source was last read. Null when nothing is known about it. */
  checkedAt: Date | null;
  /** The source hasn't been read for two days, so a change may be missing. */
  delayed: boolean;
  /** The official page offers no tickets now and no sale is coming. That isn't sold out. */
  offSale: boolean;
  officialUrl: string | null;
  /** Whether a reminder can be set at all: push is on here and their plan covers this show. */
  canRemind: boolean;
  /** Whether one of their phones can get it. */
  hasPhone: boolean;
  muted: boolean;
  /** Whether they want notifications at all. */
  pushOn: boolean;
}

/** Long enough that one failed nightly read isn't called a delay. */
const DELAYED_AFTER_MS = 48 * 3_600_000;
const SHOW_MOVED_FOR_MS = 14 * 86_400_000;

function stateOf({ startsAt, endsAt }: { startsAt: Date | null; endsAt: Date | null }, now: Date): SaleOfShow['state'] {
  if (endsAt && endsAt <= now) return 'ended';
  if (!startsAt) return 'unknown';
  return startsAt > now ? 'upcoming' : 'open';
}

async function ownShow(db: Database, userId: string, showId: string) {
  const [show] = await db
    .select({ state: shows.state, muted: shows.alertsMuted, ticketUrl: shows.ticketUrl })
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
async function groupedSales(
  db: Database, showId: string, now: Date, programs: readonly string[] = [],
): Promise<{ sale: SaleOfShow; ids: string[] }[]> {
  const rows = await db
    .select({ sale: performanceSales, performance: performances, minutesBefore: saleReminders.minutesBefore })
    .from(performanceSales)
    .innerJoin(performances, eq(performances.id, performanceSales.performanceId))
    .innerJoin(shows, and(eq(shows.id, showId), isOfShow()))
    .leftJoin(saleReminders, and(eq(saleReminders.saleId, performanceSales.id), eq(saleReminders.showId, showId)))
    .where(isListed())
    .orderBy(performanceSales.startsAt, performanceSales.id);

  const groups = new Map<string, { sale: SaleOfShow; ids: string[] }>();
  for (const { sale, performance, minutesBefore } of rows) {
    const key = JSON.stringify([performance.localTime, sale.kind, sale.name?.toLowerCase(), sale.startsAt]);
    const same = groups.get(key);
    if (same) {
      same.ids.push(sale.id);
      same.sale.minutesBefore ??= minutesBefore;
      same.sale.reminder = same.sale.minutesBefore !== null;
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
        movedFrom: sale.movedAt && now.getTime() - sale.movedAt.getTime() < SHOW_MOVED_FOR_MS ? sale.movedFrom : null,
        ownProgram: sale.kind === 'presale' && isOwnProgram(sale.name, programs),
        reminder: minutesBefore !== null,
        minutesBefore,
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

/** Everything the sale card needs. A show whose listing isn't known has no sales and no check. */
export async function salesCard(db: Database, userId: string, showId: string, now: Date = new Date()): Promise<ShowSales> {
  const show = await ownShow(db, userId, showId);
  const [prefs] = await db
    .select({ programs: userPreferences.presalePrograms, push: userPreferences.pushNotifications })
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId));
  const sales = (await groupedSales(db, showId, now, prefs?.programs)).map(({ sale }) => sale);
  const all = await db
    .select({
      source: performances.source, checkedAt: performances.lastSeenAt, ticketUrl: performances.ticketUrl,
      sourceStatus: performances.sourceStatus, status: performances.status,
    })
    .from(performances)
    .innerJoin(shows, and(eq(shows.id, showId), isOfShow()))
    .orderBy(asc(performances.sourceId));
  const [phone] = await db
    .select({ id: pushDevices.id })
    .from(pushDevices)
    .where(and(eq(pushDevices.userId, userId), isNotNull(pushDevices.token)))
    .limit(1);
  const coming = sales.filter((sale) => sale.state === 'upcoming');
  const next = coming[0] ?? sales.find((sale) => sale.state === 'open') ?? sales.find((sale) => sale.state === 'unknown');
  // Ticketmaster's answer is the one that knows about sales.
  const sources = all.some((l) => l.source === 'ticketmaster') ? all.filter((l) => l.source === 'ticketmaster') : all;
  const checkedAt = sources.length ? new Date(Math.max(...sources.map((l) => l.checkedAt.getTime()))) : null;
  // A VIP package that was taken down keeps its last answer for ever.
  const listings = sources.filter((l) => checkedAt!.getTime() - l.checkedAt.getTime() <= DELAYED_AFTER_MS);
  return {
    sales,
    nextId: next?.id ?? null,
    checkedAt,
    delayed: checkedAt !== null && now.getTime() - checkedAt.getTime() > DELAYED_AFTER_MS,
    offSale:
      listings.length > 0 &&
      listings.every((l) => l.sourceStatus === 'offsale') &&
      sales.every((sale) => sale.state === 'open' || sale.state === 'ended'),
    officialUrl: listings.find((l) => l.ticketUrl)?.ticketUrl ?? show.ticketUrl,
    canRemind:
      show.state === 'watching' && pushConfigured() &&
      (!accessPolicyOn() || covers(await getAccess(db, userId, now), { showId })),
    hasPhone: phone !== undefined,
    muted: show.muted,
    pushOn: prefs?.push ?? true,
  };
}

/** Turns the reminder for one sale on or off. Asking twice changes nothing. */
export async function setSaleReminder(
  db: Database,
  userId: string,
  { showId, saleId, on, minutesBefore = REMIND_BEFORE_DEFAULT }:
    { showId: string; saleId: string; on: boolean; minutesBefore?: RemindBefore },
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
  const same = sale.minutesBefore === minutesBefore;
  if (!same && sale.startsAt && sale.startsAt.getTime() - minutesBefore * 60_000 <= now.getTime()) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'That is too late for this sale. Choose a shorter time.' });
  }
  // A VIP package's copy of the sale can hold an older one.
  const others = group.ids.filter((id) => id !== saleId);
  await db.transaction(async (tx) => {
    if (others.length > 0) {
      await tx.delete(saleReminders).where(and(eq(saleReminders.showId, showId), inArray(saleReminders.saleId, others)));
    }
    await tx
      .insert(saleReminders)
      .values({ showId, saleId, minutesBefore, createdAt: now })
      .onConflictDoUpdate({
        target: [saleReminders.showId, saleReminders.saleId],
        set: { minutesBefore, createdAt: now },
        // Asking for the same again isn't a new wish, or it would be sent twice.
        setWhere: sql`${saleReminders.minutesBefore} <> ${minutesBefore}`,
      });
    // Asking to be told is a change of mind about hearing nothing.
    await tx.update(shows).set({ alertsMuted: false }).where(and(eq(shows.id, showId), eq(shows.alertsMuted, true)));
  });
}

/** Reminders go out a day ahead at most, and quiet hours can move one forward by less than another. */
const LOOK_AHEAD_MS = 48 * 3_600_000;

/** Reminders of a sale that is still listed, for a show still being watched. */
const standingReminders = (db: Database) =>
  db
    .select({
      userId: shows.userId,
      showId: shows.id,
      opensAt: performanceSales.startsAt,
      minutesBefore: saleReminders.minutesBefore,
      // A time we learned of later than they asked couldn't be announced before.
      askedAt: sql<Date>`greatest(${saleReminders.createdAt}, ${performanceSales.movedAt})`.mapWith(saleReminders.createdAt),
      performanceId: performances.id,
      source: performances.source,
      eventId: performances.sourceId,
      checkedAt: performances.lastSeenAt,
      quietStart: sql<string>`coalesce(${userPreferences.quietStart}, '22:00')::text`,
      quietEnd: sql<string>`coalesce(${userPreferences.quietEnd}, '08:00')::text`,
      // The venue's own clock is the best guess until their phone says.
      timeZone: sql<string | null>`coalesce(${userPreferences.timeZone}, ${venues.timeZone})`,
    })
    .from(saleReminders)
    .innerJoin(performanceSales, eq(performanceSales.id, saleReminders.saleId))
    .innerJoin(performances, eq(performances.id, performanceSales.performanceId))
    .innerJoin(shows, and(eq(shows.id, saleReminders.showId), isOfShow()))
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(userPreferences, eq(userPreferences.userId, shows.userId))
    .$dynamic();

type Standing = Awaited<ReturnType<typeof standingReminders>>[number];

const standing = (now: Date) =>
  and(
    isNotNull(performanceSales.startsAt),
    gt(performanceSales.startsAt, now),
    lte(performanceSales.startsAt, new Date(now.getTime() + LOOK_AHEAD_MS)),
    isListed(),
    eq(shows.state, 'watching'),
    eq(shows.alertsMuted, false),
  );

const isDue = ({ opensAt, minutesBefore, askedAt, quietStart, quietEnd, timeZone }: Standing, at: Date): boolean =>
  reminderIsDue({ opensAt: opensAt!, minutesBefore, askedAt }, { start: quietStart, end: quietEnd, timeZone }, at);

/** Has a phone we can reach and hasn't turned notifications off. */
const reachable = (db: Database) =>
  and(
    exists(
      db.select({ one: sql`1` }).from(pushDevices)
        .where(and(eq(pushDevices.userId, shows.userId), isNotNull(pushDevices.token))),
    ),
    or(isNull(userPreferences.pushNotifications), eq(userPreferences.pushNotifications, true)),
  );

/** Whether somebody's plan covers a show. Each person is looked up once. */
function plansAt(db: Database, now: Date) {
  const plans = new Map<string, Access>();
  return async (userId: string, showId: string): Promise<boolean> => {
    if (!accessPolicyOn()) return true;
    const access = plans.get(userId) ?? (await getAccess(db, userId, now));
    plans.set(userId, access);
    return covers(access, { showId });
  };
}

/**
 * Queues the reminders that are due, each once. It reads the sale as it is now
 * and queues only when it is due, so one that moved, was taken down, or whose
 * show was bought or changed to another night isn't announced. Run it right
 * before `deliverDuePushes`.
 *
 * Nothing is queued for somebody who can't get it right now: a notification
 * that was skipped can't be queued again, and they may still turn it on in time.
 */
export async function queueDueSaleReminders(
  db: Database,
  now: Date = new Date(),
  only?: { userIds: string[] },
): Promise<number> {
  const rows = await standingReminders(db)
    .where(
      and(
        standing(now),
        reachable(db),
        // Sent since they last set it. The rest is its dedupe key: a show that
        // was tied to a performance, or whose performance changed, gets a new one.
        notExists(
          db.select({ one: sql`1` }).from(pushNotifications).where(
            and(
              eq(pushNotifications.showId, shows.id),
              eq(pushNotifications.kind, 'sale_soon'),
              eq(pushNotifications.expiresAt, performanceSales.startsAt),
              // `about` below. Two sales that open together can have a time each.
              sql`${pushNotifications.dedupeKey} LIKE '%Z-' || ${saleReminders.minutesBefore} || ':%'`,
              sql`${pushNotifications.sendAt} >= ${saleReminders.createdAt}`,
              sql`${pushNotifications.performanceId} IS NOT DISTINCT FROM ${shows.performanceId}`,
              sql`${pushNotifications.performanceRevision} IS NOT DISTINCT FROM
                (SELECT p.revision FROM performances p WHERE p.id = ${shows.performanceId})`,
            ),
          ),
        ),
        only ? inArray(shows.userId, only.userIds) : undefined,
      ),
    )
    .orderBy(asc(performanceSales.startsAt), asc(shows.id));
  const due = rows.filter((row) => isDue(row, now));

  const inPlan = plansAt(db, now);
  let queued = 0;
  for (const { userId, showId, opensAt, minutesBefore } of due) {
    if (queued >= MAX_PER_RUN) break;
    if (!(await inPlan(userId, showId))) continue;
    // About the time and not the sale: two presales that open together are one reminder.
    const about = `${opensAt!.toISOString()}-${minutesBefore}`;
    if (await queuePush(db, { userId, showId, kind: 'sale_soon', about, sendAt: now, expiresAt: opensAt! })) queued++;
  }
  if (queued > 0) log.info({ event: 'sale_reminders.queued', queued }, 'Sale reminders queued');
  return queued;
}

/** A Ticketmaster event somebody is about to be reminded of. */
export interface EventToRecheck {
  performanceId: string;
  eventId: string;
}

const CHECKED_LATELY_MS = 2 * 3_600_000;
const OPENS_SOON_MS = 3 * 3_600_000;
const DUE_SOON_MS = 30 * 60_000;

/**
 * Sale times are read once a night, so one that moves on its last day would be
 * announced at its old time. These need another look: a reminder is about to go
 * out or the sale is about to open, and we last asked over two hours ago.
 */
export async function eventsToRecheck(
  db: Database, now: Date = new Date(), only?: { userIds: string[] },
): Promise<EventToRecheck[]> {
  const rows = await standingReminders(db)
    .where(
      and(
        standing(now),
        reachable(db),
        eq(performances.source, 'ticketmaster'),
        lt(performances.lastSeenAt, new Date(now.getTime() - CHECKED_LATELY_MS)),
        only ? inArray(shows.userId, only.userIds) : undefined,
      ),
    )
    .orderBy(asc(performanceSales.startsAt), asc(performances.id));
  const events = new Map<string, EventToRecheck>();
  const inPlan = plansAt(db, now);
  const [before, after] = [-DUE_SOON_MS, DUE_SOON_MS].map((ms) => new Date(now.getTime() + ms));
  for (const row of rows) {
    const soon =
      row.opensAt!.getTime() - now.getTime() <= OPENS_SOON_MS || (isDue(row, after!) && !isDue(row, before!));
    if (soon && !events.has(row.performanceId) && (await inPlan(row.userId, row.showId))) events.set(row.performanceId, { performanceId: row.performanceId, eventId: row.eventId });
  }
  return [...events.values()];
}
