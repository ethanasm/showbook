import { and, eq, gt, gte, inArray, isNull, or } from 'drizzle-orm';
import { db, listedPerformances, listedProductions, listingReads } from '@showbook/db';
import { todayInTimeZone } from '@showbook/shared';
import type { ListedPerformance } from './parse';
import type { SourceRead } from './read';
import type { ListingSource } from './sources';

export interface StoredRead {
  newProductions: number;
  newPerformances: number;
  /** Said not to be on sale before, and on sale now. */
  ticketsOpened: number;
  /** Date, time or status changed. */
  changed: number;
  /** Still ahead, listed until now, and not in this read. */
  missing: number;
  /** How many listed performances this read could have confirmed. */
  expected: number;
  /** So many are gone that the site probably changed and we misread it. */
  dropped: boolean;
}

const keyOf = (p: Pick<ListedPerformance, 'localDate' | 'localTime'>) => `${p.localDate} ${p.localTime?.slice(0, 5) ?? ''}`;
const same = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime();

/**
 * Adds and updates what a read found, in one transaction. Nothing is removed
 * or cancelled for being absent: the caller is told how much was, and decides
 * whether the page or our reading of it broke.
 */
export async function storeRead(
  { id: source, timeZone, site, indexUrl: listUrl }: ListingSource,
  read: SourceRead,
  readAt: Date,
): Promise<StoredRead> {
  return db.transaction(async (tx) => {
    const stored: StoredRead = { newProductions: 0, newPerformances: 0, ticketsOpened: 0, changed: 0, missing: 0, expected: 0, dropped: false };

    const before = await tx
      .select({ id: listedPerformances.id, url: listedProductions.url, missingSince: listedPerformances.missingSince })
      .from(listedPerformances)
      .innerJoin(listedProductions, eq(listedProductions.id, listedPerformances.productionId))
      .where(
        and(
          eq(listedProductions.source, source),
          or(
            gt(listedPerformances.startsAt, readAt),
            and(isNull(listedPerformances.startsAt), gt(listedPerformances.localDate, readAt.toISOString().slice(0, 10))),
          ),
        ),
      );

    // Runs without their performances: each counts as one.
    const runsBefore = await tx
      .select({ id: listedProductions.id, url: listedProductions.url, missingSince: listedProductions.missingSince })
      .from(listedProductions)
      .where(and(eq(listedProductions.source, source), gte(listedProductions.runEnd, todayInTimeZone(timeZone, readAt))));

    const seen = new Set<string>();
    for (const production of read.productions) {
      const facts = {
        title: production.title,
        runStart: production.run?.start ?? null,
        runEnd: production.run?.end ?? null,
        room: production.room ?? null,
        roomAddress: production.roomAddress ?? null,
        support: production.support?.length ? production.support : null,
        saleState: production.saleState ?? null,
        missingSince: null,
      };
      const [row] = await tx
        .insert(listedProductions)
        .values({ source, url: production.url, ...facts, firstSeenAt: readAt, lastSeenAt: readAt })
        .onConflictDoUpdate({
          target: [listedProductions.source, listedProductions.url],
          set: { ...facts, lastSeenAt: readAt },
        })
        .returning();
      if (same(row!.firstSeenAt, readAt)) stored.newProductions++;

      const known = await tx.select().from(listedPerformances).where(eq(listedPerformances.productionId, row!.id));
      const byId = new Map(known.map((k) => [k.sourceId, k]));
      const byTime = new Map(known.map((k) => [keyOf(k), k]));
      const ids = new Set(production.performances.map((p) => p.sourceId));
      for (const { salesOpened, ...performance } of production.performances) {
        // A site that gives a performance a new id hasn't added a second one
        // at the same time.
        const atThatTime = byTime.get(keyOf(performance));
        const existing =
          byId.get(performance.sourceId) ??
          (atThatTime && !ids.has(atThatTime.sourceId) && !seen.has(atThatTime.id) ? atThatTime : undefined);
        const status = performance.status ?? existing?.status ?? 'scheduled';
        const later = performance.saleStartsAt !== null && performance.saleStartsAt > readAt;
        const onSale = salesOpened === true && status !== 'cancelled' && !later;
        const notYet = salesOpened === false || later;
        const values = {
          ...performance,
          timeZone,
          // What a page stops saying is kept, not blanked.
          status,
          endsAt: performance.endsAt ?? (existing && keyOf(existing) === keyOf(performance) ? existing.endsAt : null),
          room: performance.room ?? existing?.room ?? null,
          ticketUrl: performance.ticketUrl ?? existing?.ticketUrl ?? null,
          saleStartsAt: performance.saleStartsAt ?? existing?.saleStartsAt ?? null,
          missingSince: null,
          ticketsSeenAt: existing?.ticketsSeenAt ?? (onSale ? readAt : null),
          notOnSaleAt: notYet && !existing?.ticketsSeenAt ? readAt : (existing?.notOnSaleAt ?? null),
          lastSeenAt: readAt,
        };
        if (!existing) {
          await tx.insert(listedPerformances).values({ ...values, productionId: row!.id, firstSeenAt: readAt });
          stored.newPerformances++;
          continue;
        }
        seen.add(existing.id);
        if (onSale && !existing.ticketsSeenAt && existing.notOnSaleAt) stored.ticketsOpened++;
        if (keyOf(existing) !== keyOf(performance) || existing.status !== status) stored.changed++;
        await tx.update(listedPerformances).set(values).where(eq(listedPerformances.id, existing.id));
      }
    }

    const notRead = new Set([...read.failed, ...read.skipped]);
    // One on the list that couldn't be told which it is may be any of them.
    const unnamed = notRead.has(listUrl);
    const checked = before.filter((b) => !b.missingSince && !unnamed && !notRead.has(b.url));
    const gone = checked.filter((b) => !seen.has(b.id)).map((b) => b.id);
    if (gone.length > 0) {
      await tx.update(listedPerformances).set({ missingSince: readAt }).where(inArray(listedPerformances.id, gone));
    }
    const listed = new Set(read.productions.map((p) => p.url));
    const runsChecked = runsBefore.filter((b) => !b.missingSince && !unnamed && !notRead.has(b.url));
    const runsGone = runsChecked.filter((b) => !listed.has(b.url)).map((b) => b.id);
    if (runsGone.length > 0) {
      await tx.update(listedProductions).set({ missingSince: readAt }).where(inArray(listedProductions.id, runsGone));
    }
    stored.expected = checked.length + runsChecked.length;
    stored.missing = gone.length + runsGone.length;
    // Said every night while nothing at all is left of what was ahead, and
    // once when most of it goes, which may be true.
    const nothingLeft =
      before.length + runsBefore.length > 0 && notRead.size === 0 && read.productions.every((p) => p.performances.length === 0 && !p.run);
    stored.dropped = nothingLeft || stored.missing * 2 > stored.expected;

    // A page that fails every night keeps this from moving, and the morning
    // check says so.
    if (read.failed.length === 0) {
      const level = site === 'runs' ? ('productions' as const) : ('performances' as const);
      await tx
        .insert(listingReads)
        .values({ source, lastReadAt: readAt, level })
        .onConflictDoUpdate({ target: listingReads.source, set: { lastReadAt: readAt, level } });
    }
    return stored;
  });
}
