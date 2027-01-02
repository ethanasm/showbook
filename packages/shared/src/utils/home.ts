import { lastShowDay } from './add-show-timing';
import { isOnToday, showDaysAway } from './dates';
import { formatVenueLabel } from './format';
import { playsAt, showNight, venueTime, type ShowNight, type ShowNightInput, type StagePlace } from './show-night';

/**
 * What Home shows, the same on the website and in the app: which show is on
 * the ticket and which ones are in each list.
 */

export interface HomeShow extends ShowNightInput {
  id: string;
  createdAt: string | Date;
}

export interface HomeSections<T> {
  /** The show on the ticket, and how the ticket looks right now. */
  hero: { show: T; night: ShowNight } | null;
  /** The heading over it. */
  heading: 'Next up' | 'Today' | 'Tonight' | 'After the show';
  /** The next three after it. */
  upcoming: T[];
  /** The last three that are over. */
  recent: T[];
  /** Three shows that wait for a date, watched without one or postponed: those with tickets first, then the newest. */
  undated: T[];
}

const SECTION_SIZE = 3;
/** How long a show with no known end keeps the ticket from another one that day. */
const SHOW_LENGTH_MS = 3 * 3_600_000;
const time = (value: string | Date) => new Date(value).getTime();
const ascending = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Sorts by date, then by start; one without a known start goes last. */
const startKey = ({ date, clock }: HomeShow) => `${date} ${clock?.startsAt ?? clock?.start ?? '~'}`;

/** By the venue's clock, or the reader's date where its zone isn't known. */
function isOver({ date, endDate, clock }: HomeShow, now: number): boolean {
  return clock?.overAt ? now >= time(clock.overAt) : (showDaysAway(lastShowDay(date!, endDate), now) ?? -1) < 0;
}

/** Started a while ago and nobody said when it ends. */
function likelyDone({ date, endDate, clock }: HomeShow, now: number): boolean {
  return !!clock?.startsAt && !clock.endsAt && !(endDate && endDate > date!) && now >= time(clock.startsAt) + SHOW_LENGTH_MS;
}

/** A show that is over or marked as attended, on its own day by the venue's clock. Not one they missed or sold. */
function attendedToday(show: HomeShow, now: number): boolean {
  if (show.attendance) return false;
  const { dayStartsAt, overAt } = show.clock ?? {};
  const oneNight = show.kind === 'festival' || !show.endDate || show.endDate === show.date;
  return dayStartsAt && overAt && oneNight ? now >= time(dayStartsAt) && now < time(overAt) : isOnToday(show, now);
}

export function homeSections<T extends HomeShow>(shows: readonly T[], now: number = Date.now()): HomeSections<T> {
  const rows = shows
    .map((show) => ({ show, night: showNight(show, now) }))
    // A cancelled show is neither coming up nor one they went to.
    .filter(({ show, night }) => night.phase !== 'cancelled' && show.ticketStatus !== 'cancelled')
    // Over by the venue's clock, whatever the nightly job has done by then.
    .map((row) => (row.night.phase === 'past' && row.show.state !== 'past' ? { ...row, show: { ...row.show, state: 'past' } as T } : row));

  // Today's show has the ticket until it is over, the earliest first, or the
  // latest once they all are. One that has ended, has probably ended (its start was hours ago), or is
  // marked as attended, makes way for another on the same date, but not for
  // the next day's once it is past midnight. A festival marked as attended
  // counts from its last day, so tonight's concert goes first.
  const done = ({ show, night }: (typeof rows)[number]) => night.phase === 'wrap' || likelyDone(show, now);
  const order = (row: (typeof rows)[number]) =>
    row.show.state === 'past' ? `${lastShowDay(row.show.date!, row.show.endDate)}c` : `${row.show.date}${done(row) ? 'b' : 'a'}`;
  const today = rows
    .filter(({ show, night }) =>
      night.phase === 'past' ? attendedToday(show, now) : ['today', 'live', 'wrap'].includes(night.phase),
    )
    .sort((a, b) => {
      const starts = ascending(startKey(a.show), startKey(b.show));
      return ascending(order(a), order(b)) || (order(a).endsWith('a') ? starts : -starts);
    })[0];

  const dated = rows.filter((row) => row.show.date !== null && row !== today && row.night.phase !== 'postponed');
  const ahead = dated
    .filter((row) => row.show.state !== 'past' && !isOver(row.show, now))
    .sort((a, b) => ascending(startKey(a.show), startKey(b.show)));
  const hero = today ?? ahead[0] ?? null;

  const word = hero?.night.tag;
  return {
    hero,
    heading:
      hero === null || hero !== today
        ? 'Next up'
        : hero.night.look === 'archive'
          ? 'After the show'
          : word === 'Today'
            ? 'Today'
            : 'Tonight',
    upcoming: ahead.filter((row) => row !== hero && !done(row)).slice(0, SECTION_SIZE).map((row) => row.show),
    recent: dated
      .filter(({ show }) => show.state === 'past')
      .sort((a, b) => ascending(b.show.date!, a.show.date!))
      .slice(0, SECTION_SIZE)
      .map((row) => row.show),
    undated: rows
      .filter(({ show, night }) => night.phase === 'postponed' || (show.date === null && show.state === 'watching'))
      .sort(
        (a, b) =>
          Number(b.show.state === 'ticketed') - Number(a.show.state === 'ticketed') ||
          time(b.show.createdAt) - time(a.show.createdAt),
      )
      .slice(0, SECTION_SIZE)
      .map((row) => row.show),
  };
}

/** The date on a row's tile. A postponed show's old one says nothing any more. */
export const homeRowDate = ({ date, schedule }: Pick<ShowNightInput, 'date' | 'schedule'>): string | null =>
  schedule === 'postponed' ? null : date;

/** The line under a show's name in a list: "The Fillmore · San Francisco · 8 PM PT", without what isn't known. */
export function homeRowDetail(
  show: Pick<ShowNightInput, 'clock' | 'schedule'> & { venue: { name: string; city?: string | null }; place?: StagePlace | null },
): string {
  const postponed = show.schedule === 'postponed';
  return [
    postponed && 'Postponed',
    formatVenueLabel({ name: playsAt(show), city: show.venue.city }),
    !postponed && venueTime(show.clock?.start, show.clock?.zone),
  ]
    .filter(Boolean)
    .join(' · ');
}
