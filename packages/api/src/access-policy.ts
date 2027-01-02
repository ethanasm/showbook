/**
 * Free Logbook, Showbook Pro and the free pass for one show: who may cause
 * work that costs money or draws on a shared key.
 *
 * Off, and it can't be turned on for the live site: `ACCESS_POLICY=enforce`
 * counts only with pretend subscriptions (`BILLING_MODE=test`, which refuses
 * the live database). While it is off nothing here reads the database, and
 * everyone keeps the access they have today.
 *
 * It is checked where the money is spent, next to the daily limits in
 * `spend.ts`, so a new caller is covered without knowing about it. It is read
 * again at every call, and a queued job makes its calls when it runs, so work
 * queued by somebody who has since lost Pro stops there. Nightly jobs have no
 * user: they narrow their own rows with `paidWork`.
 */

import { and, eq, inArray, isNotNull, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { performances, shows, showPasses, showSchedules, users, venues, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { isDemoUserId, needsSubscription } from '@showbook/shared';
import { accessPolicyOn } from './billing/mode';
import type { CostActor } from './cost-actor';
import { passEndsAt, passSchedule } from './show-pass-time';
import { isOnePerformance } from './show-sales';
import { getSubscriptionAccess } from './subscription';

const log = child({ component: 'api.access' });

type Db = Pick<Database, 'select'>;

export type Access =
  | { tier: 'free' }
  | { tier: 'pass'; showId: string; venueId: string; endsAt: Date | null }
  | { tier: 'pro' };

/** Every pass that was used, or one account's, and whether it has ended. */
async function usedPasses(db: Db, now: Date, userId?: string) {
  const rows = await db
    .select({
      showId: shows.id,
      venueId: shows.venueId,
      ticketedAt: showPasses.ticketedAt,
      lastDay: showPasses.lastDay,
      state: shows.state,
      date: shows.date,
      venueZone: venues.timeZone,
      schedule: showSchedules,
      performance: performances,
    })
    .from(showPasses)
    .innerJoin(shows, and(eq(shows.id, showPasses.showId), eq(shows.userId, showPasses.userId)))
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(performances, isOnePerformance())
    .leftJoin(showSchedules, eq(showSchedules.showId, shows.id))
    .where(and(isNotNull(showPasses.claimedAt), userId ? eq(showPasses.userId, userId) : undefined));
  return rows.map((row) => {
    const endsAt = passEndsAt({ ...row, performance: passSchedule(row) });
    return { showId: row.showId, venueId: row.venueId, endsAt, ended: endsAt !== null && endsAt <= now };
  });
}

/** A paid, trial or free-for-good account. */
async function hasPro(db: Db, userId: string, now: Date): Promise<boolean> {
  // It spends like a free account, whatever its visitors get to look at.
  if (isDemoUserId(userId)) return false;
  const access = await getSubscriptionAccess(db, userId, now);
  return access !== null && !needsSubscription(access);
}

/** What an account has right now. Only meaningful while the policy is on. */
export async function getAccess(db: Db, userId: string, now: Date = new Date()): Promise<Access> {
  if (await hasPro(db, userId, now)) return { tier: 'pro' };
  const pass = (await usedPasses(db, now, userId)).find(({ ended }) => !ended);
  return pass ? { tier: 'pass', showId: pass.showId, venueId: pass.venueId, endsAt: pass.endsAt } : { tier: 'free' };
}

/** The one show or venue a piece of work is for. */
export interface WorkTarget {
  showId?: string;
  venueId?: string;
}

export function covers(access: Access, target: WorkTarget | undefined): boolean {
  if (access.tier !== 'pass') return access.tier === 'pro';
  return target?.showId === access.showId || (target?.venueId !== undefined && target.venueId === access.venueId);
}

/**
 * Whether the plan of whoever is behind this call covers it. System work and
 * the operator's exempt accounts are not on a plan.
 */
export async function planCovers(
  db: Db,
  actor: CostActor,
  work: { api: string },
  now: Date = new Date(),
): Promise<boolean> {
  if (!accessPolicyOn() || actor.kind !== 'user' || actor.exempt) return true;
  const access = await getAccess(db, actor.userId, now);
  if (covers(access, actor.target)) return true;
  log.info(
    { event: 'access.plan_denied', userId: actor.userId, tier: access.tier, api: work.api },
    'Refused: not part of this plan',
  );
  return false;
}

/**
 * Whether somebody's plan shows them what was worked out for this show, such as
 * its predicted setlist. That costs nothing to read, so it isn't refused where
 * money is spent. The demo shows everything.
 */
export async function planIncludesShow(db: Db, userId: string, showId: string, now: Date = new Date()): Promise<boolean> {
  if (!accessPolicyOn() || isDemoUserId(userId)) return true;
  return covers(await getAccess(db, userId, now), { showId });
}

// ---------------------------------------------------------------------------
// Nightly jobs
// ---------------------------------------------------------------------------

/** Conditions that keep a nightly job to the rows somebody's plan covers. */
export interface PaidWork {
  /** Accounts with Pro. */
  userIds: string[];
  show: (columns?: { id: SQLWrapper; userId: SQLWrapper }) => SQL;
  /** The show of a pass that has ended. Its setlist is still looked up, once. */
  endedPass: (showId: SQLWrapper) => SQL<boolean>;
  /** On a covered show's bill, or followed by somebody with Pro. */
  performer: (id: SQLWrapper) => SQL;
  /** Where a covered show is, or followed by somebody with Pro. */
  venue: (id: SQLWrapper) => SQL;
}

/** Null while the policy is off: the job does what it always did. */
export async function paidWork(db: Db, now: Date = new Date()): Promise<PaidWork | null> {
  if (!accessPolicyOn()) return null;
  const everyone = await db.select({ id: users.id }).from(users);
  const userIds: string[] = [];
  for (const { id } of everyone) if (await hasPro(db, id, now)) userIds.push(id);
  const passes = await usedPasses(db, now);
  const passShows = passes.filter(({ ended }) => !ended).map((pass) => pass.showId);
  const endedShows = passes.filter(({ ended }) => ended).map((pass) => pass.showId);
  const show: PaidWork['show'] = (columns = { id: shows.id, userId: shows.userId }) =>
    or(inArray(columns.userId as typeof shows.userId, userIds), inArray(columns.id as typeof shows.id, passShows))!;
  const aliased = show({ id: sql`s.id`, userId: sql`s.user_id` });
  return {
    userIds,
    show,
    endedPass: (id) => inArray(id as typeof shows.id, endedShows) as SQL<boolean>,
    performer: (id) => sql`(
      EXISTS (SELECT 1 FROM show_performers sp JOIN shows s ON s.id = sp.show_id WHERE sp.performer_id = ${id} AND ${aliased})
      OR EXISTS (SELECT 1 FROM user_performer_follows f WHERE f.performer_id = ${id} AND ${inArray(sql`f.user_id`, userIds)}))`,
    venue: (id) => sql`(
      EXISTS (SELECT 1 FROM shows s WHERE s.venue_id = ${id} AND ${aliased})
      OR EXISTS (SELECT 1 FROM user_venue_follows f WHERE f.venue_id = ${id} AND ${inArray(sql`f.user_id`, userIds)}))`,
  };
}
