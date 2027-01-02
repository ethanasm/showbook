import { eq, performanceSales, performances, sql, type Database } from '@showbook/db';

export interface SaleInput {
  kind: 'public' | 'presale';
  /** What the source calls a presale. Null for the public sale. */
  name: string | null;
  /** Null when the source lists the sale without a usable time. */
  startsAt: Date | null;
  endsAt: Date | null;
  url: string | null;
}

export interface RecordedSales {
  added: number;
  /** Starts at another time than before, or has a time for the first time. */
  moved: number;
  /** No longer listed. */
  gone: number;
}

const sameTime = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime();

/**
 * Stores every sale a source lists for a performance. Call it in a
 * transaction, which keeps two runs from adding the same sale twice.
 *
 * Sources give sales no id. One with the same name and start is the same sale,
 * and after those, one with the same name is that sale at another time. A sale
 * that isn't listed any more keeps its row, because most of them have ended.
 */
export async function recordSales(
  tx: Pick<Database, 'select' | 'insert' | 'update'>,
  performanceId: string,
  listed: readonly SaleInput[],
  now: Date,
): Promise<RecordedSales> {
  const result: RecordedSales = { added: 0, moved: 0, gone: 0 };
  await tx.select({ id: performances.id }).from(performances).where(eq(performances.id, performanceId)).for('update');
  const left = await tx
    .select()
    .from(performanceSales)
    .where(eq(performanceSales.performanceId, performanceId))
    // A listed one is the likelier match for a sale that moved.
    .orderBy(sql`${performanceSales.missingSince} desc nulls first`, performanceSales.startsAt, performanceSales.id);

  const take = (match: (row: (typeof left)[number]) => boolean) => {
    const at = left.findIndex(match);
    return at < 0 ? undefined : left.splice(at, 1)[0];
  };
  const named = (sale: SaleInput) => (row: (typeof left)[number]) => row.kind === sale.kind && row.name === sale.name;
  const unique = listed.filter(
    (sale, i) =>
      listed.findIndex((s) => s.kind === sale.kind && s.name === sale.name && sameTime(s.startsAt, sale.startsAt)) === i,
  );
  const unchanged = unique.map((sale) => take((row) => named(sale)(row) && sameTime(row.startsAt, sale.startsAt)));

  for (const [i, sale] of unique.entries()) {
    const row = unchanged[i] ?? take(named(sale));
    if (!row) {
      await tx.insert(performanceSales).values({ ...sale, performanceId, firstSeenAt: now, lastSeenAt: now });
      result.added++;
      continue;
    }
    const moved = !sameTime(row.startsAt, sale.startsAt);
    if (moved) result.moved++;
    await tx
      .update(performanceSales)
      .set({ ...sale, url: sale.url ?? row.url, revision: row.revision + (moved ? 1 : 0), lastSeenAt: now, missingSince: null,
        // A later presale can take over the row of one that has been. That isn't a move.
        ...(moved && { movedAt: now, movedFrom: sale.startsAt && !row.missingSince && row.startsAt && row.startsAt > now ? row.startsAt : null }) })
      .where(eq(performanceSales.id, row.id));
  }
  for (const row of left) {
    if (row.missingSince) continue;
    await tx.update(performanceSales).set({ missingSince: now }).where(eq(performanceSales.id, row.id));
    result.gone++;
  }
  return result;
}
