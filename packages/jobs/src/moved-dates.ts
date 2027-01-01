import { announcements, db, showAnnouncementLinks, shows } from '@showbook/db';
import type { TMEvent } from '@showbook/api';
import { child } from '@showbook/observability';
import { and, eq, inArray } from 'drizzle-orm';

const log = child({ component: 'discover-ingest' });

/** The night a Ticketmaster event is listed for. */
export interface ListedNight {
  date: string;
  /** Ticketmaster says this event was moved to its date. */
  rescheduled: boolean;
}

/** The part of an announcement that a moved date changes. */
export interface AnnouncementNights {
  id: string;
  kind: string;
  sourceEventId: string | null;
  showDate: string;
  performanceDates: string[] | null;
}

/** A multi-night announcement, with the nights this fetch listed for it. */
interface ListedRun {
  row: AnnouncementNights;
  nights: ListedNight[];
}

/**
 * Null when Ticketmaster has no date to go by: a postponed event keeps its old
 * date, or carries a placeholder, until the new one is set.
 */
export function listedNight(event: TMEvent): ListedNight | null {
  const start = event.dates?.start as
    | (TMEvent['dates']['start'] & { dateTBA?: boolean; dateTBD?: boolean })
    | undefined;
  const status = event.dates?.status?.code;
  if (!start?.localDate || !/^\d{4}-\d{2}-\d{2}$/.test(start.localDate)) return null;
  if (start.dateTBA || start.dateTBD || status === 'postponed') return null;
  return { date: start.localDate, rescheduled: status === 'rescheduled' };
}

function nightsOf(row: AnnouncementNights): string[] {
  return row.performanceDates?.length ? row.performanceDates : [row.showDate];
}

/**
 * Follows the nights that Ticketmaster moved, over one fetch.
 *
 * A single-night announcement is one event, so its date is simply that event's.
 * A run doesn't record which event is which night. A night it stops listing may
 * have moved, or may only be off sale, so nights are dropped from a run only
 * while it lists at least as many rescheduled ones.
 */
export class MovedDates {
  private readonly runs = new Map<string, ListedRun>();

  constructor(private readonly today = new Date().toISOString().slice(0, 10)) {}

  /** An announcement as it was before this fetch, and a night listed for it. */
  async seen(row: AnnouncementNights, eventId: string, night: ListedNight): Promise<void> {
    if (nightsOf(row).length > 1) {
      const run = this.runs.get(row.id);
      if (run) run.nights.push(night);
      else this.runs.set(row.id, { row, nights: [night] });
      return;
    }
    // Any other event id on the row is a VIP package or the like, which can
    // trail behind the show itself.
    if (row.sourceEventId !== eventId || row.showDate === night.date) return;
    await move(row, [night.date], new Map([[row.showDate, night.date]]));
  }

  /** Call once every event of the fetch has been seen. */
  async applyToRuns(): Promise<void> {
    for (const { row, nights } of this.runs.values()) {
      const before = nightsOf(row);
      const listed = new Set(nights.map((n) => n.date));
      const rescheduled = new Set(nights.filter((n) => n.rescheduled).map((n) => n.date));
      // Tonight's show is no longer listed once it has started.
      const unlisted = before.filter((d) => d > this.today && !listed.has(d));
      const gone = unlisted.length <= rescheduled.size ? unlisted : [];
      const after = [...new Set([...before.filter((d) => !gone.includes(d)), ...listed])].sort();
      if (after.length === before.length && after.every((d) => before.includes(d))) continue;

      const arrived = [...rescheduled].filter((d) => !before.includes(d));
      const moved = new Map<string, string>();
      if (gone.length === 1 && arrived.length === 1) moved.set(gone[0]!, arrived[0]!);
      try {
        await move(row, after, moved);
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
 * Gives the announcement its new nights. Shows people are watching from it
 * move too while they still have the old date, because the nightly job deletes
 * a watched show once its date has passed. Tickets are left alone.
 */
async function move(
  row: AnnouncementNights,
  dates: string[],
  moved: ReadonlyMap<string, string>,
): Promise<void> {
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  const before = [...nightsOf(row)].sort();
  let watchers = 0;
  await db.transaction(async (tx) => {
    await tx
      .update(announcements)
      .set({ showDate: first, runStartDate: first, runEndDate: last, performanceDates: dates })
      .where(eq(announcements.id, row.id));

    const moveWatched = async (from: string, set: { date: string; endDate?: string }) => {
      const updated = await tx
        .update(shows)
        .set({ ...set, updatedAt: new Date() })
        .where(
          and(
            eq(shows.state, 'watching'),
            eq(shows.date, from),
            inArray(
              shows.id,
              tx
                .select({ id: showAnnouncementLinks.showId })
                .from(showAnnouncementLinks)
                .where(eq(showAnnouncementLinks.announcementId, row.id)),
            ),
          ),
        )
        .returning({ id: shows.id });
      watchers += updated.length;
    };
    // A festival is watched whole, from its first day to its last.
    if (row.kind === 'festival') await moveWatched(before[0]!, { date: first, endDate: last });
    else for (const [from, to] of moved) await moveWatched(from, { date: to });
  });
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
