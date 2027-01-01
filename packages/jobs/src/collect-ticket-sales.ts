import { announcements, db, venues } from '@showbook/db';
import { recordPerformance, recordSales, type TmListing } from '@showbook/api';
import { child } from '@showbook/observability';
import { eq } from 'drizzle-orm';

const ownLog = child({ component: 'jobs.ticket_sales' });

/** So many failures in a row mean the database, not the event. */
const GIVE_UP_AFTER = 5;
/** Enough events that not one of them naming a sale means we misread them. */
const ENOUGH_TO_JUDGE = 50;

/**
 * Keeps when tickets to each fetched Ticketmaster performance go on sale,
 * presales included. It reads answers the ingest already has, so it makes no
 * calls of its own, and no screen shows what it stores. It never throws: the
 * ingest it runs in matters more. `TICKET_SALES=off` stops it.
 *
 * Only for events that became an announcement. Ticketmaster lists each VIP
 * package of a show as an event, so one night can have several performances
 * here under the same announcement, date and time.
 */
export async function collectTicketSales(
  listings: ReadonlyMap<string, TmListing>,
  now: Date = new Date(),
  log: Pick<typeof ownLog, 'info' | 'warn' | 'error'> = ownLog,
): Promise<void> {
  if (process.env.TICKET_SALES === 'off' || listings.size === 0) return;
  const startedAt = Date.now();
  const counts = { events: listings.size, stored: 0, withSales: 0, upcoming: 0, added: 0, moved: 0, gone: 0, failed: 0 };
  let firstError: unknown;
  try {
    const rows = await db
      .select({
        id: announcements.id,
        venueId: announcements.venueId,
        timeZone: venues.timeZone,
        eventId: announcements.sourceEventId,
        otherEventIds: announcements.extraSourceEventIds,
      })
      .from(announcements)
      .innerJoin(venues, eq(venues.id, announcements.venueId))
      .where(eq(announcements.source, 'ticketmaster'));
    const announcementOf = new Map(
      rows.flatMap((row) => [row.eventId, ...(row.otherEventIds ?? [])].flatMap((id) => (id ? [[id, row] as const] : []))),
    );

    let failedInARow = 0;
    for (const { eventId, sales, ...listing } of listings.values()) {
      const announcement = announcementOf.get(eventId);
      if (!announcement) continue;
      try {
        const recorded = await db.transaction(async (tx) => {
          const performance = await recordPerformance(tx, {
            ...listing,
            source: 'ticketmaster',
            sourceId: eventId,
            venueId: announcement.venueId,
            announcementId: announcement.id,
            timeZone: listing.timeZone ?? announcement.timeZone,
          });
          return sales && (await recordSales(tx, performance.id, sales, now));
        });
        failedInARow = 0;
        counts.stored++;
        if (sales?.length) counts.withSales++;
        counts.upcoming += sales?.filter((sale) => sale.startsAt && sale.startsAt > now).length ?? 0;
        counts.added += recorded?.added ?? 0;
        counts.moved += recorded?.moved ?? 0;
        counts.gone += recorded?.gone ?? 0;
      } catch (err) {
        firstError ??= err;
        counts.failed++;
        if (++failedInARow >= GIVE_UP_AFTER) break;
      }
    }
  } catch (err) {
    firstError = err;
  }
  const line = { event: 'ticket_sales.collected', ...counts, durationMs: Date.now() - startedAt };
  if (firstError) log.error({ ...line, err: firstError, status: 'error' }, 'Some ticket sale times were not stored');
  else if (counts.stored >= ENOUGH_TO_JUDGE && counts.withSales === 0) {
    log.warn({ ...line, status: 'dropped', alert: 'action' }, 'Ticketmaster named no sale time for any event');
  } else log.info({ ...line, status: 'ok' }, 'Ticket sale times stored');
}
