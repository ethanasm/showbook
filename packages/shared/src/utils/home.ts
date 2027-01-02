import { lastShowDay } from './add-show-timing';
import { isOnToday, showDaysAway } from './dates';
import { formatVenueLabel } from './format';
import { showNight, venueTime, type ShowNight, type ShowNightInput } from './show-night';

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
  /** The three newest watched shows that have no date yet. */
  undated: T[];
}

const SECTION_SIZE = 3;
const time = (value: string | Date) => new Date(value).getTime();
const ascending = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A show that is over or marked as attended, on its own day by the venue's clock. */
function attendedToday(show: HomeShow, now: number): boolean {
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

  // Today's show has the ticket until it is over. One that has ended, or is
  // marked as attended, makes way for another on the same date, but not for
  // the next day's once it is past midnight. A festival marked as attended
  // counts from its last day, so tonight's concert goes first.
  const order = ({ show, night }: (typeof rows)[number]) =>
    show.state === 'past' ? `${lastShowDay(show.date!, show.endDate)}b` : `${show.date}${night.phase === 'wrap' ? 'a' : ''}`;
  const today = rows
    .filter(({ show, night }) =>
      night.phase === 'past' ? attendedToday(show, now) : ['today', 'live', 'wrap'].includes(night.phase),
    )
    .sort((a, b) => ascending(order(a), order(b)))[0];

  const dated = rows.filter((row) => row.show.date !== null && row !== today);
  const ahead = dated
    .filter(({ show }) => show.state !== 'past' && (showDaysAway(lastShowDay(show.date!, show.endDate), now) ?? -1) >= 0)
    .sort((a, b) => ascending(a.show.date!, b.show.date!));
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
    upcoming: ahead.filter((row) => row !== hero).slice(0, SECTION_SIZE).map((row) => row.show),
    recent: dated
      .filter(({ show }) => show.state === 'past')
      .sort((a, b) => ascending(b.show.date!, a.show.date!))
      .slice(0, SECTION_SIZE)
      .map((row) => row.show),
    undated: rows
      .filter(({ show }) => show.date === null && show.state === 'watching')
      .sort((a, b) => time(b.show.createdAt) - time(a.show.createdAt))
      .slice(0, SECTION_SIZE)
      .map((row) => row.show),
  };
}

/** The line under a show's name in a list: "The Fillmore · San Francisco · 8 PM PT", without what isn't known. */
export function homeRowDetail(show: Pick<ShowNightInput, 'clock'> & { venue: { name: string; city?: string | null } }): string {
  return [formatVenueLabel({ name: show.venue.name, city: show.venue.city }), venueTime(show.clock?.start, show.clock?.zone)]
    .filter(Boolean)
    .join(' · ');
}
