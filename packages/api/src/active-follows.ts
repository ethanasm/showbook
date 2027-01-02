/**
 * Which follows count. Free Logbook keeps every artist and venue somebody
 * follows but works for a few of them; the rest are set aside, not deleted,
 * and count again with Pro.
 *
 * `active` in the two tables is only what they chose. With Pro, and while the
 * plans are off, it is ignored. On Free the chosen ones count, and until
 * somebody has chosen, or while more are marked than fit, the newest do.
 */

import { desc, eq, inArray, sql } from 'drizzle-orm';
import { performers, userPerformerFollows, userVenueFollows, venues, type Database } from '@showbook/db';
import { getAccess } from './access-policy';
import { accessPolicyOn } from './billing/mode';
import { FollowLimitError, type FollowKind } from './follow-caps';
import { loadPerformerNameOverrides } from './performer-names';
import { loadVenueNameOverrides } from './venue-names';

/** How many of each count on Free Logbook and with a pass for one show. */
export const FREE_FOLLOWS = { artists: 3, venues: 1 } as const;

export type FollowLimits = Record<FollowKind, number>;

export interface FollowedItem {
  id: string;
  name: string;
  active: boolean;
}

export interface FollowList {
  artists: FollowedItem[];
  venues: FollowedItem[];
  /** Null when everything they follow counts. */
  limits: FollowLimits | null;
}

type Reader = Pick<Database, 'select'>;

export async function followLimits(db: Reader, userId: string, now: Date = new Date()): Promise<FollowLimits | null> {
  if (!accessPolicyOn()) return null;
  return (await getAccess(db, userId, now)).tier === 'pro' ? null : FREE_FOLLOWS;
}

/** The newest first, which decides until somebody chooses. */
async function followRows(db: Reader, userId: string, kind: FollowKind) {
  return kind === 'artists'
    ? db
        .select({ id: userPerformerFollows.performerId, active: userPerformerFollows.active })
        .from(userPerformerFollows)
        .where(eq(userPerformerFollows.userId, userId))
        .orderBy(desc(userPerformerFollows.followedAt), userPerformerFollows.performerId)
    : db
        .select({ id: userVenueFollows.venueId, active: userVenueFollows.active })
        .from(userVenueFollows)
        .where(eq(userVenueFollows.userId, userId))
        .orderBy(desc(userVenueFollows.followedAt), userVenueFollows.venueId);
}

const countingIds = (rows: { id: string; active: boolean }[], limit: number | undefined): string[] =>
  (limit === undefined ? rows : rows.filter((row) => row.active).slice(0, limit)).map((row) => row.id);

/** The ids of what somebody follows and that counts now, the newest first. */
export async function activeFollowIds(db: Reader, userId: string, kind: FollowKind): Promise<string[]> {
  const limits = await followLimits(db, userId);
  return countingIds(await followRows(db, userId, kind), limits?.[kind]);
}

/** How many more than Free Logbook keeps active, so there is something to choose. */
export async function followsOver(db: Reader, userId: string): Promise<number> {
  const over = async (kind: FollowKind) => Math.max(0, (await followRows(db, userId, kind)).length - FREE_FOLLOWS[kind]);
  return (await over('artists')) + (await over('venues'));
}

export async function listFollows(db: Database, userId: string): Promise<FollowList> {
  const limits = await followLimits(db, userId);
  const list = async (kind: FollowKind): Promise<FollowedItem[]> => {
    const rows = await followRows(db, userId, kind);
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return [];
    const counting = new Set(countingIds(rows, limits?.[kind]));
    const table = kind === 'artists' ? performers : venues;
    const names = new Map(
      (await db.select({ id: table.id, name: table.name }).from(table).where(inArray(table.id, ids))).map((r) => [r.id, r.name]),
    );
    const own = await (kind === 'artists' ? loadPerformerNameOverrides : loadVenueNameOverrides)(db, userId, ids);
    return ids.map((id) => ({ id, name: own.get(id) ?? names.get(id) ?? '', active: counting.has(id) }));
  };
  return { artists: await list('artists'), venues: await list('venues'), limits };
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

async function lockFollows(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`user_follows:${userId}`}))`);
}

async function markActive(tx: Tx, userId: string, kind: FollowKind, ids: string[]): Promise<void> {
  if (kind === 'artists') {
    await tx
      .update(userPerformerFollows)
      .set({ active: ids.length ? inArray(userPerformerFollows.performerId, ids) : sql`false` })
      .where(eq(userPerformerFollows.userId, userId));
  } else {
    await tx
      .update(userVenueFollows)
      .set({ active: ids.length ? inArray(userVenueFollows.venueId, ids) : sql`false` })
      .where(eq(userVenueFollows.userId, userId));
  }
}

/** Chooses which follows count on Free Logbook. The others stay followed. Ids they don't follow are ignored. */
export async function setActiveFollows(
  db: Database, userId: string, { artistIds, venueIds }: { artistIds: string[]; venueIds: string[] },
): Promise<FollowList> {
  // While there are no plans there is nothing to choose, and a choice made now would count later.
  if (!accessPolicyOn()) return listFollows(db, userId);
  const limits = await followLimits(db, userId);
  await db.transaction(async (tx) => {
    await lockFollows(tx, userId);
    for (const [kind, ids] of [['artists', artistIds], ['venues', venueIds]] as const) {
      const followed = new Set((await followRows(tx, userId, kind)).map((row) => row.id));
      const chosen = [...new Set(ids)].filter((id) => followed.has(id));
      if (limits && chosen.length > limits[kind]) throw new FollowLimitError({ kind, max: limits[kind], active: [], wanted: null });
      await markActive(tx, userId, kind, chosen);
    }
  });
  return listFollows(db, userId);
}

/** Follows it if there is room. Otherwise nothing changes, and it answers with what has the places. */
async function tryFollow(
  db: Database, userId: string, kind: FollowKind, id: string, replacing?: string,
): Promise<{ max: number; counting: string[] } | null> {
  const limits = await followLimits(db, userId);
  const add = (tx: Pick<Database, 'insert'>) =>
    kind === 'artists'
      ? tx.insert(userPerformerFollows).values({ userId, performerId: id }).onConflictDoNothing()
      : tx.insert(userVenueFollows).values({ userId, venueId: id }).onConflictDoNothing();
  if (!limits) {
    await add(db);
    return null;
  }
  const max = limits[kind];
  return db.transaction(async (tx) => {
    await lockFollows(tx, userId);
    const counting = countingIds(await followRows(tx, userId, kind), max);
    if (counting.includes(id)) return null;
    const kept = counting.filter((each) => each !== replacing);
    if (kept.length >= max) return { max, counting };
    await add(tx);
    await markActive(tx, userId, kind, [id, ...kept]);
    return null;
  });
}

/**
 * Follows an artist or a venue, or makes a followed one count. At the limit,
 * `replacing` says which one is set aside for it. Without that, nothing
 * changes and the error names what counts now.
 */
export async function follow(
  db: Database, userId: string, kind: FollowKind, id: string, replacing?: string,
): Promise<void> {
  const full = await tryFollow(db, userId, kind, id, replacing);
  if (!full) return;
  const all = (await listFollows(db, userId))[kind];
  const table = kind === 'artists' ? performers : venues;
  const [wanted] = await db.select({ name: table.name }).from(table).where(eq(table.id, id));
  const own = await (kind === 'artists' ? loadPerformerNameOverrides : loadVenueNameOverrides)(db, userId, [id]);
  throw new FollowLimitError({
    kind, max: full.max, wanted: own.get(id) ?? wanted?.name ?? null, active: all.filter((each) => full.counting.includes(each.id)).map(({ id, name }) => ({ id, name })),
  });
}

/** Follows an artist from an import. It counts at once only where there is room, so it can't push out a chosen one. */
export async function followImported(db: Database, userId: string, performerId: string): Promise<void> {
  if (!(await tryFollow(db, userId, 'artists', performerId))) return;
  await db.insert(userPerformerFollows).values({ userId, performerId, active: false }).onConflictDoNothing();
}
