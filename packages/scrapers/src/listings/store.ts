import { and, eq, gt, isNull, max, or, sql } from 'drizzle-orm';
import { db, listedPerformances, listedProductions } from '@showbook/db';
import type { ListedPerformance } from './parse';
import type { SourceRead } from './read';
import type { ListingSource } from './sources';

export interface StoredRead {
  newProductions: number;
  newPerformances: number;
  /** Listed without tickets before, and on sale now. */
  ticketsOpened: number;
  /** Date, time or status changed. */
  changed: number;
  /** Still ahead, in the last good read, and not in this one. */
  missing: number;
  /** How many of the last good read's performances this one could have confirmed. */
  expected: number;
}

const keyOf = (p: Pick<ListedPerformance, 'localDate' | 'localTime'>) => `${p.localDate} ${p.localTime?.slice(0, 5) ?? ''}`;
const same = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime();

/**
 * Adds and updates what a read found, in one transaction. Nothing is removed
 * or cancelled for being absent: the caller is told how much was, and decides
 * whether the page or our reading of it broke.
 */
export async function storeRead(
  { id: source, timeZone }: ListingSource,
  read: SourceRead,
  readAt: Date,
): Promise<StoredRead> {
  return db.transaction(async (tx) => {
    const stored: StoredRead = { newProductions: 0, newPerformances: 0, ticketsOpened: 0, changed: 0, missing: 0, expected: 0 };

    const [last] = await tx
      .select({ at: max(listedPerformances.lastSeenAt) })
      .from(listedPerformances)
      .innerJoin(listedProductions, eq(listedProductions.id, listedPerformances.productionId))
      .where(eq(listedProductions.source, source));
    const before = last?.at
      ? await tx
          .select({ id: listedPerformances.id, url: listedProductions.url })
          .from(listedPerformances)
          .innerJoin(listedProductions, eq(listedProductions.id, listedPerformances.productionId))
          .where(
            and(
              eq(listedProductions.source, source),
              eq(listedPerformances.lastSeenAt, last.at),
              or(
                gt(listedPerformances.startsAt, readAt),
                and(isNull(listedPerformances.startsAt), gt(listedPerformances.localDate, sql`${readAt.toISOString()}::timestamptz::date`)),
              ),
            ),
          )
      : [];

    const seen = new Set<string>();
    for (const production of read.productions) {
      const [row] = await tx
        .insert(listedProductions)
        .values({ source, url: production.url, title: production.title, firstSeenAt: readAt, lastSeenAt: readAt })
        .onConflictDoUpdate({
          target: [listedProductions.source, listedProductions.url],
          set: { title: production.title, lastSeenAt: readAt },
        })
        .returning();
      if (same(row!.firstSeenAt, readAt)) stored.newProductions++;

      const known = await tx.select().from(listedPerformances).where(eq(listedPerformances.productionId, row!.id));
      const ids = new Set(production.performances.map((p) => p.sourceId));
      for (const { offersTickets, ...performance } of production.performances) {
        // A site that gives a performance a new id hasn't added a second one
        // at the same time.
        const existing =
          known.find((k) => k.sourceId === performance.sourceId) ??
          known.find((k) => !ids.has(k.sourceId) && !seen.has(k.id) && keyOf(k) === keyOf(performance));
        const onSale =
          offersTickets && performance.status !== 'cancelled' && !(performance.saleStartsAt && performance.saleStartsAt > readAt);
        const values = {
          ...performance,
          timeZone,
          ticketsSeenAt: existing?.ticketsSeenAt ?? (onSale ? readAt : null),
          lastSeenAt: readAt,
        };
        if (!existing) {
          await tx.insert(listedPerformances).values({ ...values, productionId: row!.id, firstSeenAt: readAt });
          stored.newPerformances++;
          continue;
        }
        seen.add(existing.id);
        if (onSale && !existing.ticketsSeenAt) stored.ticketsOpened++;
        if (keyOf(existing) !== keyOf(performance) || existing.status !== performance.status) stored.changed++;
        await tx.update(listedPerformances).set(values).where(eq(listedPerformances.id, existing.id));
      }
    }

    const checked = before.filter((b) => !read.failed.includes(b.url));
    stored.expected = checked.length;
    stored.missing = checked.filter((b) => !seen.has(b.id)).length;
    return stored;
  });
}
