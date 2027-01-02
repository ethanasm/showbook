import { announcements, db, eq, performances, and, venues } from '@showbook/db';
import { LISTING_PREFIX, matchOrCreateVenue, readTmListing, recordPerformance, recordSales, scheduleChangesOn, type TMEvent, type TmListing } from '@showbook/api';
import { child } from '@showbook/observability';
import { isNull, notLike, or } from 'drizzle-orm';
import { moveLeftBehind, type LeftBehind } from './moved-dates';
import type { EventRun } from './run-grouping';

const ownLog = child({ component: 'jobs.ticket_sales' });

/** So many failures in a row mean the database, not the event. */
const GIVE_UP_AFTER = 5;
/** Enough events that not one of them naming a sale time means we misread them. */
const ENOUGH_TO_JUDGE = 50;

type Run = Pick<EventRun, 'venueId' | 'productionName' | 'kind' | 'sourceEventIds' | 'extraSourceEventIds'>;

/** Every announcement, the one to prefer first. */
async function loadAnnouncements() {
  const rows = await db
    .select({
      id: announcements.id,
      venueId: announcements.venueId,
      kind: announcements.kind,
      productionName: announcements.productionName,
      dates: announcements.performanceDates,
      discoveredAt: announcements.discoveredAt,
      source: announcements.source,
      timeZone: venues.timeZone,
      eventId: announcements.sourceEventId,
      otherEventIds: announcements.extraSourceEventIds,
    })
    .from(announcements)
    .innerJoin(venues, eq(venues.id, announcements.venueId))
    // A row read from the venue's own site gives way to Ticketmaster's.
    .where(or(isNull(announcements.sourceEventId), notLike(announcements.sourceEventId, `${LISTING_PREFIX}%`)));
  // A night merged into a run keeps its own row while somebody saved it. Both
  // then name the event, and the run is the one that stays.
  return rows.sort(
    (a, b) =>
      (b.dates?.length ?? 1) - (a.dates?.length ?? 1) ||
      a.discoveredAt.getTime() - b.discoveredAt.getTime() ||
      a.id.localeCompare(b.id),
  );
}

/**
 * Keeps when tickets to each fetched Ticketmaster performance go on sale,
 * presales included. It reads answers the ingest already has, so it makes no
 * calls of its own, and no screen shows what it stores. Nothing here throws:
 * the ingest it runs in matters more. `TICKET_SALES=off` stops it.
 *
 * Only for events that became an announcement. Ticketmaster lists each VIP
 * package of a show as an event, so one night can have several performances
 * here under the same announcement, date and time.
 */
export class TicketSales {
  private readonly listings = new Map<string, TmListing & { fetchedAt: Date }>();
  /** A run's announcement doesn't name its nights, so the ingest says which are whose. */
  private readonly runs = new Map<string, Run>();
  private readonly off = process.env.TICKET_SALES === 'off';
  /** Watched shows whose night moved. Most follow their performance; the rest move after it. */
  readonly left: LeftBehind[] = [];
  private failed = 0;
  private firstError: unknown;

  constructor(private readonly log: Pick<typeof ownLog, 'info' | 'warn' | 'error'> = ownLog) {}

  read(events: readonly TMEvent[], fetchedAt: Date = new Date()): void {
    if (this.off) return;
    for (const event of events) {
      try {
        const listing = readTmListing(event);
        if (listing) this.listings.set(listing.eventId, { ...listing, fetchedAt });
      } catch (err) {
        this.fail(err);
      }
    }
  }

  inRun(run: Run): void {
    for (const id of [...run.sourceEventIds, ...run.extraSourceEventIds]) this.runs.set(id, run);
  }

  /** Call it once the announcements are as they will stay. */
  async store(now: Date = new Date()): Promise<void> {
    await this.storeListings(now);
    await moveLeftBehind(this.left);
  }

  private async storeListings(now: Date): Promise<void> {
    if (this.listings.size === 0 && !this.firstError) return;
    const startedAt = Date.now();
    const counts = { stored: 0, unmatched: 0, outdated: 0, withSales: 0, upcoming: 0, added: 0, moved: 0, gone: 0 };
    try {
      const rows = await loadAnnouncements();
      const byEvent = new Map<string, (typeof rows)[number]>();
      for (const row of rows) {
        if (row.source !== 'ticketmaster') continue;
        for (const id of [row.eventId, ...(row.otherEventIds ?? [])]) if (id && !byEvent.has(id)) byEvent.set(id, row);
      }
      // A run can also have extended what we read on the venue's own site.
      const ofRun = (run: Run | undefined, date: string) => {
        if (!run) return undefined;
        const same = rows.filter((r) => r.venueId === run.venueId && r.productionName === run.productionName && r.kind === run.kind);
        return same.find((r) => r.dates?.includes(date)) ?? same[0];
      };

      let failedInARow = 0;
      for (const listing of this.listings.values()) {
        const announcement = ofRun(this.runs.get(listing.eventId), listing.localDate) ?? byEvent.get(listing.eventId);
        if (!announcement) {
          counts.unmatched++;
          continue;
        }
        try {
          const recorded = await storeTmListing(listing, announcement);
          failedInARow = 0;
          if (!recorded) {
            counts.outdated++;
            continue;
          }
          counts.stored++;
          if (listing.sales?.some((sale) => sale.startsAt)) counts.withSales++;
          counts.upcoming += listing.sales?.filter((sale) => sale.startsAt && sale.startsAt > now).length ?? 0;
          counts.added += recorded.added;
          counts.moved += recorded.moved;
          counts.gone += recorded.gone;
        } catch (err) {
          this.fail(err);
          if (++failedInARow >= GIVE_UP_AFTER) break;
        }
      }
    } catch (err) {
      this.firstError ??= err;
    }
    const line = {
      event: 'ticket_sales.collected',
      events: this.listings.size,
      ...counts,
      failed: this.failed,
      durationMs: Date.now() - startedAt,
    };
    if (this.firstError) {
      this.log.error({ ...line, err: this.firstError, status: 'error' }, 'Some ticket sale times were not stored');
    } else if (counts.stored >= ENOUGH_TO_JUDGE && counts.withSales === 0) {
      this.log.warn({ ...line, status: 'dropped', alert: 'action' }, 'Ticketmaster named no sale time for any event');
    } else this.log.info({ ...line, status: 'ok' }, 'Ticket sale times stored');
  }

  private fail(err: unknown): void {
    this.firstError ??= err;
    this.failed++;
  }
}

/**
 * Where an event we know was moved to. The announcement keeps the venue it
 * was found at, and Ticketmaster has several ids for the rooms of one place,
 * so it moved only when it names another id than last time and another name.
 */
async function newVenue({ eventId, venue }: TmListing): Promise<string | null> {
  if (!scheduleChangesOn() || !venue?.id || !venue.name?.trim() || !venue.city?.name) return null;
  const [known] = await db
    .select({ sourceVenueId: performances.sourceVenueId, name: venues.name })
    .from(performances)
    .innerJoin(venues, eq(venues.id, performances.venueId))
    .where(and(eq(performances.source, 'ticketmaster'), eq(performances.sourceId, eventId)));
  if (!known?.sourceVenueId || known.sourceVenueId === venue.id) return null;
  if (known.name.toLowerCase() === venue.name.trim().toLowerCase()) return null;
  const { latitude, longitude } = venue.location ?? {};
  const match = await matchOrCreateVenue({
    name: venue.name,
    city: venue.city.name,
    stateRegion: venue.state?.name,
    country: venue.country?.countryCode,
    tmVenueId: venue.id,
    ...(latitude && longitude && { lat: Number(latitude), lng: Number(longitude) }),
    deferPlacesForUser: true,
  });
  return match.venue.id;
}

/** Null when a later answer is stored already: the nightly run keeps its answers until its end. */
export async function storeTmListing(
  { fetchedAt, ...read }: TmListing & { fetchedAt: Date },
  announcement: { id: string | null; venueId: string; timeZone: string | null },
) {
  const movedTo = await newVenue(read);
  const { eventId, sales, dateSettled, venue, ...listing } = read;
  return db.transaction(async (tx) => {
    const [known] = await tx
      .select({
        lastSeenAt: performances.lastSeenAt,
        localDate: performances.localDate,
        localTime: performances.localTime,
        endsAt: performances.endsAt,
        venueId: performances.venueId,
        sourceVenueId: performances.sourceVenueId,
      })
      .from(performances)
      .where(and(eq(performances.source, 'ticketmaster'), eq(performances.sourceId, eventId)))
      .for('update');
    if (known && known.lastSeenAt > fetchedAt) return null;
    const performance = await recordPerformance(tx, {
      ...listing,
      // Until a postponed show has its new date, it keeps the old one.
      ...(known && !dateSettled && { localDate: known.localDate, localTime: known.localTime, endsAt: known.endsAt }),
      source: 'ticketmaster',
      sourceId: eventId,
      // Once it is known to have moved, the announcement no longer says where it is.
      venueId: movedTo ?? (known?.sourceVenueId ? known.venueId : announcement.venueId),
      // While changes aren't followed, a new one is left for the day they are.
      sourceVenueId: (scheduleChangesOn() ? null : known?.sourceVenueId) ?? venue?.id ?? null,
      announcementId: announcement.id,
      timeZone: listing.timeZone ?? announcement.timeZone,
      seenAt: fetchedAt,
    });
    return sales ? recordSales(tx, performance.id, sales, fetchedAt) : { added: 0, moved: 0, gone: 0 };
  });
}
