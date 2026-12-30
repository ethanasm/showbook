import { and, eq, inArray } from 'drizzle-orm';
import { userPerformerNames, type Database } from '@showbook/db';

/**
 * Per-user performer name overrides ("aliases").
 *
 * Editing an artist's name no longer mutates the shared `performers.name`; it
 * writes a row in `user_performer_names` (see `performers.rename`). Every read
 * path that surfaces a performer name to a specific user resolves the override
 * here, falling back to the canonical name. The helpers rewrite the `name`
 * field on whatever row shape they're handed, so they work uniformly across
 * direct selects and relational rows. Mirrors `venue-names.ts`.
 */

/**
 * Batch-load this user's performer-name overrides for the given performer ids.
 * Returns a `performerId -> customName` Map. Short-circuits to an empty Map
 * when there are no ids, so callers pay at most one cheap, PK-indexed query.
 */
export async function loadPerformerNameOverrides(
  db: Database,
  userId: string,
  performerIds: readonly string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(performerIds)].filter(Boolean);
  if (unique.length === 0) return new Map();
  const rows = await db
    .select({
      performerId: userPerformerNames.performerId,
      customName: userPerformerNames.customName,
    })
    .from(userPerformerNames)
    .where(
      and(
        eq(userPerformerNames.userId, userId),
        inArray(userPerformerNames.performerId, unique),
      ),
    );
  return new Map(rows.map((r) => [r.performerId, r.customName]));
}

/**
 * Rewrite a flat list of rows that each carry `id` (the performer id) + `name`,
 * replacing `name` with the user's override when one exists. Returns the same
 * array reference when there are no overrides so callers pay nothing extra in
 * the common case.
 */
export async function applyPerformerNameOverrides<
  T extends { id: string; name: string },
>(db: Database, userId: string, rows: T[]): Promise<T[]> {
  if (rows.length === 0) return rows;
  const overrides = await loadPerformerNameOverrides(
    db,
    userId,
    rows.map((r) => r.id),
  );
  if (overrides.size === 0) return rows;
  return rows.map((r) => {
    const custom = overrides.get(r.id);
    return custom ? { ...r, name: custom } : r;
  });
}

/**
 * Rewrite rows where the performer is referenced by a separate id field and a
 * separate name field (e.g. `{ performerId, headlinerName }`). `getId` and
 * `setName` adapt the helper to whatever shape the caller has. Returns the
 * same array reference when there are no overrides.
 */
export async function applyPerformerNameOverridesBy<T>(
  db: Database,
  userId: string,
  rows: T[],
  getId: (row: T) => string | null | undefined,
  setName: (row: T, name: string) => T,
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const ids = rows
    .map((r) => getId(r))
    .filter((x): x is string => Boolean(x));
  const overrides = await loadPerformerNameOverrides(db, userId, ids);
  if (overrides.size === 0) return rows;
  return rows.map((row) => {
    const id = getId(row);
    const custom = id ? overrides.get(id) : undefined;
    return custom ? setName(row, custom) : row;
  });
}
