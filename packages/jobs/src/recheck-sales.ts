import { isNull, sql } from 'drizzle-orm';
import { and, db, eq, performances, performanceSales, venues } from '@showbook/db';
import { eventsToRecheck, eventTimeZone, getEvent, readTmListing, TM_INTERACTIVE, type TMEvent } from '@showbook/api';
import { child } from '@showbook/observability';
import { storeTmListing } from './collect-ticket-sales';

const log = child({ component: 'jobs.recheck_sales' });

/** The reminders wait for these, and the next minute has the rest. */
const MAX_PER_RUN = 5;
const TRY_AGAIN_MS = 15 * 60_000;

/** When an event we got no answer for may be asked about again. */
const waiting = new Map<string, number>();
/** Events Ticketmaster didn't know the last time. Once can be a hiccup. */
const notFound = new Set<string>();
const LOOK_TWICE_MS = 3 * 60_000;

type Ask = (eventId: string) => Promise<TMEvent | null>;
const askTicketmaster: Ask = (eventId) => getEvent(eventId, TM_INTERACTIVE);

/**
 * Asks Ticketmaster again about the sales somebody is about to be reminded of,
 * right before the reminders go out. Without an answer the last known time
 * stands. Nothing here throws: a reminder at the time we know is better than
 * none.
 */
export async function recheckSales(
  now: Date = new Date(),
  // Without a key every event looks as if it were gone.
  ask: Ask | null = process.env.TICKETMASTER_API_KEY ? askTicketmaster : null,
  only?: { userIds: string[] },
): Promise<void> {
  if (!ask || process.env.TICKET_SALES === 'off') return;
  const counts = { checked: 0, moved: 0, gone: 0, failed: 0 };
  let firstError: unknown;
  try {
    for (const [id, until] of waiting) if (until <= now.getTime()) waiting.delete(id);
    const events = (await eventsToRecheck(db, now, only)).filter(({ eventId }) => !waiting.has(eventId));
    // At once, so that a slow Ticketmaster holds up the notifications only briefly.
    await Promise.all(events.slice(0, MAX_PER_RUN).map(async ({ eventId, performanceId }) => {
      try {
        const event = await ask(eventId);
        if (event) {
          const [performance] = await db
            .select({
              id: performances.announcementId,
              venueId: performances.venueId,
              timeZone: sql<string | null>`coalesce(${performances.timeZone}, ${venues.timeZone})`,
            })
            .from(performances)
            .innerJoin(venues, eq(venues.id, performances.venueId))
            .where(eq(performances.id, performanceId));
          if (!performance) return;
          // Without one, a sale is judged by where the day ends last.
          if (event.dates && !eventTimeZone(event)) event.dates.timezone = performance.timeZone ?? undefined;
          const listing = readTmListing(event);
          if (!listing) throw new Error('The event has no date');
          notFound.delete(eventId);
          const stored = await storeTmListing({ ...listing, fetchedAt: now }, performance);
          counts.moved += stored?.moved ?? 0;
          counts.gone += stored?.gone ?? 0;
        } else if (!notFound.has(eventId)) {
          notFound.add(eventId);
          waiting.set(eventId, now.getTime() + LOOK_TWICE_MS);
        } else {
          notFound.delete(eventId);
          // Ticketmaster doesn't have it any more. Nothing says that the show
          // is off, but its sale can't be announced.
          const gone = await db
            .update(performanceSales)
            .set({ missingSince: now })
            .where(and(eq(performanceSales.performanceId, performanceId), isNull(performanceSales.missingSince)))
            .returning({ id: performanceSales.id });
          counts.gone += gone.length;
        }
        counts.checked++;
      } catch (err) {
        firstError ??= err;
        counts.failed++;
        waiting.set(eventId, now.getTime() + TRY_AGAIN_MS);
      }
    }));
  } catch (err) {
    firstError ??= err;
    counts.failed++;
  }
  if (counts.checked + counts.failed === 0) return;
  const line = { event: 'sale_reminders.rechecked', ...counts };
  if (firstError) log.warn({ ...line, err: firstError }, 'Some sale times could not be checked again');
  else log.info(line, 'Sale times checked again');
}
