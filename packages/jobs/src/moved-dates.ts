import { announcements, db, showAnnouncementLinks, shows } from '@showbook/db';
import { changeSchedule, followsChanges, holdShow, scheduleChangesOn, type TMEvent } from '@showbook/api';
import { child } from '@showbook/observability';
import { and, eq } from 'drizzle-orm';

const log = child({ component: 'discover-ingest' });

/** The night a Ticketmaster event is listed for. */
export interface ListedNight {
  date: string;
  /** HH:MM at the venue, if it is settled. */
  time?: string | null;
  /** Ticketmaster says this event was moved to its date. */
  rescheduled: boolean;
  /**
   * False while a postponed event has no new date. It then keeps its old one
   * or carries a placeholder.
   */
  settled: boolean;
  /** A VIP package or a pass for several nights, which has its own date. */
  isPackage: boolean;
}

const PACKAGE = new RegExp(
  [
    String.raw`\b(vip|packages?|bundles?|parking|upgrades?|meet (&|and|n) greet|official platinum)\b`,
    String.raw`\b(weekend|season|(\d+|two|three|four|both|multi|all)[- ]?(days?|nights?))[- ](pass|passes|tickets?)\b`,
    // "Band - 2 Day", "Band: Both Nights"
    String.raw`[-:(] ?(\d+|two|three|four|both|all)[- ]?(days?|nights?)\)?$`,
  ].join('|'),
  'i',
);

/** Ticketmaster only tells a package from the show itself by its name. */
export const isPackageName = (name: string | undefined): boolean => PACKAGE.test(name ?? '');

/** The part of an announcement that a moved date changes. */
export interface AnnouncementNights {
  id: string;
  kind: string;
  sourceEventId: string | null;
  extraSourceEventIds: string[] | null;
  showDate: string;
  performanceDates: string[] | null;
}

interface Listed {
  row: AnnouncementNights;
  nights: Array<ListedNight & { eventId: string }>;
}

interface Change {
  dates: string[];
  /** The old and the new date of a night, when it is certain which became which. */
  moved?: { from: string; to: string };
}

export function listedNight(event: TMEvent | undefined): ListedNight | null {
  const start = event?.dates?.start as
    | (TMEvent['dates']['start'] & { dateTBA?: boolean; dateTBD?: boolean })
    | undefined;
  const status = event?.dates?.status?.code;
  if (!start?.localDate || !/^\d{4}-\d{2}-\d{2}$/.test(start.localDate)) return null;
  return {
    date: start.localDate,
    time: start.timeTBA || start.noSpecificTime ? null : (start.localTime?.slice(0, 5) ?? null),
    rescheduled: status === 'rescheduled',
    settled: !start.dateTBA && !start.dateTBD && status !== 'postponed',
    isPackage: isPackageName(event?.name),
  };
}

export function nightsOf(row: Pick<AnnouncementNights, 'showDate' | 'performanceDates'>): string[] {
  return row.performanceDates?.length ? [...row.performanceDates].sort() : [row.showDate];
}

/** A watched show whose night moved, for after the performances were stored. */
export interface LeftBehind {
  showId: string;
  from: string;
  to: string;
  time: string | null;
}

/**
 * Moves the watched shows that storing their performance didn't: it isn't
 * known which performance they are, or it was never stored. A watched show
 * left on a date that has passed would be deleted.
 */
export async function moveLeftBehind(left: LeftBehind[]): Promise<void> {
  for (const { showId, from, to, time } of left.splice(0)) {
    try {
      await db.transaction(async (tx) => {
        const held = await holdShow(tx, showId);
        if (held?.show.state !== 'watching' || held.show.date !== from) return;
        await changeSchedule(tx, held, {
          to: { status: 'scheduled', date: to, time, timeZone: null },
          source: 'seller',
          checkedAt: new Date(),
        });
      });
    } catch (err) {
      log.error({ err, event: 'discover.ingest.dates_change_failed', showId }, 'Failed to follow a moved night');
    }
  }
}

/** Follows the nights that Ticketmaster moved, over one fetch. */
export class MovedDates {
  private readonly listed = new Map<string, Listed>();

  constructor(
    /** With schedule changes on, gets the watched shows for `moveLeftBehind`. */
    private readonly left: LeftBehind[],
    private readonly today = new Date().toISOString().slice(0, 10),
  ) {}

  /** An announcement as it was before this fetch, and a night listed for it. */
  seen(row: AnnouncementNights, eventId: string, night: ListedNight): void {
    const entry = this.listed.get(row.id);
    if (entry) entry.nights.push({ ...night, eventId });
    else this.listed.set(row.id, { row, nights: [{ ...night, eventId }] });
  }

  /** Call once every event of the fetch has been seen. */
  async apply(): Promise<void> {
    for (const entry of this.listed.values()) {
      const { row, nights } = entry;
      const stored = [row.sourceEventId, ...(row.extraSourceEventIds ?? [])];
      const isSingle =
        row.sourceEventId && nightsOf(row).length === 1 && nights.every((n) => stored.includes(n.eventId));
      const change = isSingle ? singleNight(entry) : run(entry, this.today);
      if (!change) continue;
      try {
        const times = new Set(nights.filter((n) => n.date === change.moved?.to && n.time).map((n) => n.time!));
        await move(row, change, times.size === 1 ? [...times][0]! : null, this.left);
      } catch (err) {
        log.error(
          { err, event: 'discover.ingest.dates_change_failed', announcementId: row.id },
          'Failed to follow a moved night',
        );
      }
    }
  }
}

/**
 * The event ids stored on a single-night row are that night's: the show itself
 * and its VIP packages or passes, which can trail behind when it moves. Any of
 * them can be the row's own id. A pass for two nights can also change to the
 * other night, so while the show isn't listed a package moves the row only if it
 * is rescheduled, or if every event of the row was listed.
 */
function singleNight({ row, nights }: Listed): Change | null {
  const ids = [row.sourceEventId, ...(row.extraSourceEventIds ?? [])];
  const show = nights.filter((n) => !n.isPackage);
  const allListed = ids.every((id) => nights.some((n) => n.eventId === id));
  const trusted = show.length ? show : allListed ? nights : nights.filter((n) => n.rescheduled);
  const settled = trusted.filter((n) => n.settled);
  const only = (list: ListedNight[]) => {
    const dates = new Set(list.map((n) => n.date));
    return dates.size === 1 ? [...dates][0] : undefined;
  };
  const to =
    only(settled) ??
    only(settled.filter((n) => n.rescheduled)) ??
    settled.find((n) => n.eventId === row.sourceEventId)?.date;
  const from = nightsOf(row)[0]!;
  return to && to !== from ? { dates: [to], moved: { from, to } } : null;
}

/**
 * A run doesn't record which event is which night. A night it stops listing
 * may have moved, or may only be off sale, so nights are dropped only when at
 * least as many rescheduled ones arrive with the same fetch.
 */
function run({ row, nights: all }: Listed, today: string): Change | null {
  const before = nightsOf(row);
  // The ids a run stores from the start are duplicates of a night, mostly VIP
  // packages, which can stay on the old date for a while. They count only once
  // rescheduled. A festival's can be its other days.
  const packages =
    row.sourceEventId || row.kind === 'festival' ? [] : (row.extraSourceEventIds ?? []);
  const nights = all.filter((n) => n.rescheduled || !packages.includes(n.eventId));
  const listed = new Set(nights.filter((n) => n.settled || before.includes(n.date)).map((n) => n.date));
  const arrived = new Set(
    nights.filter((n) => n.settled && n.rescheduled && !before.includes(n.date)).map((n) => n.date),
  );
  // Tonight's show is no longer listed once it has started.
  const unlisted = before.filter((d) => d > today && !listed.has(d));
  const gone = unlisted.length <= arrived.size ? unlisted : [];
  const dates = [...new Set([...before.filter((d) => !gone.includes(d)), ...listed])].sort();
  if (dates.length === before.length && dates.every((d) => before.includes(d))) return null;
  return {
    dates,
    ...(gone.length === 1 && arrived.size === 1 && { moved: { from: gone[0]!, to: [...arrived][0]! } }),
  };
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Gives the announcement its new nights. Shows people are watching from it
 * move too while they still have the old date, because the nightly job deletes
 * a watched show once its date has passed. Tickets are left alone.
 */
async function move(row: AnnouncementNights, { dates, moved }: Change, time: string | null, left: LeftBehind[]): Promise<void> {
  const before = nightsOf(row);
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  const oldFirst = before[0]!;
  const oldLast = before[before.length - 1]!;
  let watchers = 0;
  const waiting: LeftBehind[] = [];
  await db.transaction(async (tx) => {
    await tx
      .update(announcements)
      .set({ showDate: first, runStartDate: first, runEndDate: last, performanceDates: dates })
      .where(eq(announcements.id, row.id));

    // A festival is watched whole, from its first day to its last.
    const festival = row.kind === 'festival';
    const from = festival ? oldFirst : moved?.from;
    if (!from || (festival && dates.includes(oldFirst) && dates.includes(oldLast))) return;
    const watched = await tx
      .select({ id: shows.id, endDate: shows.endDate, userId: shows.userId, venueId: shows.venueId })
      .from(shows)
      .innerJoin(showAnnouncementLinks, eq(showAnnouncementLinks.showId, shows.id))
      .where(
        and(
          eq(showAnnouncementLinks.announcementId, row.id),
          eq(shows.state, 'watching'),
          eq(shows.date, from),
        ),
      );
    for (const show of watched) {
      if (scheduleChangesOn() && !festival && (await followsChanges(tx, show))) {
        waiting.push({ showId: show.id, from, to: moved!.to, time });
        watchers++;
        continue;
      }
      const to = festival ? first : moved!.to;
      let endDate = show.endDate;
      if (endDate && festival && endDate === oldLast && before.length > 1) endDate = last;
      else if (endDate) endDate = addDays(endDate, (Date.parse(to) - Date.parse(from)) / 86_400_000);
      if (to === from && endDate === show.endDate) continue;
      await tx.update(shows).set({ date: to, endDate, updatedAt: new Date() }).where(eq(shows.id, show.id));
      watchers++;
    }
  });
  left.push(...waiting);
  log.info(
    {
      event: 'discover.ingest.dates_changed',
      announcementId: row.id,
      kind: row.kind,
      from: before.filter((d) => !dates.includes(d)),
      to: dates.filter((d) => !before.includes(d)),
      watchers,
    },
    'Ticketmaster changed the nights of a listing',
  );
}
