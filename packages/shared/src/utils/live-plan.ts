import { formatClockTime } from './performance-label';
import { isVenuePlaceholder } from './format';
import { playsAt, seatLabel, showNight, type ShowNightInput, type StagePlace } from './show-night';

/**
 * What an iPhone's lock screen and Dynamic Island say about a show on its day.
 * iOS draws them without running the app, so the plan carries what they say
 * once the next moment has passed (`later`), and nothing that would stop being
 * true. Nothing else about the show leaves the app: no order, price or note.
 */

export interface LivePlan {
  /** Details are kept out while the phone may be locked. */
  hidden: boolean;
  title: string;
  place: string;
  seat: string | null;
  /** When `countTo` comes, in ms. Null: `pill` instead. */
  countTo: number | null;
  /** What follows the countdown ("to doors"), and the same on its own line. */
  countWords: string;
  countLabel: string;
  pill: string;
  /** The pill once `staleAt` has passed and the app hasn't run since; the title when hidden. */
  later: string;
  times: { label: string; value: string }[];
  foot: string;
  button: string;
}

export interface LiveShow extends ShowNightInput {
  id: string;
  title: string;
  venue: { name: string; city: string | null };
  place?: StagePlace | null;
  seat: string | null;
  ticketUrl?: string | null;
}

export interface LiveActivityPlan {
  showId: string;
  plan: LivePlan;
  /** The next moment that changes what it says, in ms. Null: nothing known. */
  staleAt: number | null;
}

/** How long before the doors, or the start, it appears. iOS ends one after 8 hours. */
const LEAD_MS = 4 * 3_600_000;

const ms = (iso: string | null | undefined): number | null => (iso ? Date.parse(iso) : null);

/** "Pacific time". Null where the phone can't name the zone. */
function zoneWord(timeZone: string | null | undefined, at: number): string | null {
  if (!timeZone) return null;
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longGeneric' })
      .formatToParts(new Date(at))
      .find((part) => part.type === 'timeZoneName')?.value;
    return name && / Time$/.test(name) ? name.replace(/ Time$/, ' time') : null;
  } catch {
    return null;
  }
}

/** What to show for one show right now, or null when it has nothing to be on a lock screen for. */
export function livePlan(
  show: LiveShow,
  { now = Date.now(), hidden = false, offline = false }: { now?: number; hidden?: boolean; offline?: boolean } = {},
): LiveActivityPlan | null {
  const { clock } = show;
  const startsAt = ms(clock?.startsAt);
  const doorsAt = ms(clock?.doorsAt);
  const first = doorsAt ?? startsAt;
  if (show.state !== 'ticketed' || first === null || now < first - LEAD_MS) return null;
  const night = showNight(show, now);
  // A festival's times are its first day's.
  const festivalDay = show.endDate && show.date && show.endDate > show.date && night.lead === 'On now';
  if ((night.phase !== 'today' && night.phase !== 'live') || festivalDay) return null;

  const day = night.tag ?? 'Today';
  const endsAt = ms(clock?.endsAt);
  const until = (at: number, what: string, then: string) => ({
    countTo: at,
    countWords: `to ${what}`,
    countLabel: `Until ${what}`,
    pill: '',
    later: then,
    staleAt: at,
  });
  const says = (pill: string, later = pill, staleAt: number | null = null) => ({ countTo: null, countWords: '', countLabel: '', pill, later, staleAt });
  const { staleAt, ...moment } =
    night.phase === 'live'
      ? endsAt === null
        ? says('Started')
        : says('Live now', 'Show ended', endsAt)
      : doorsAt !== null && now < doorsAt
        ? until(doorsAt, 'doors', 'Show day')
        : doorsAt === null && startsAt !== null
          ? until(startsAt, 'start', 'Started')
          : startsAt === null
            ? says('Doors open')
            : says('Doors open', 'Started', startsAt);

  if (hidden) {
    const { staleAt: over, ...still } = says('Private', 'Show ended', endsAt ?? ms(clock?.overAt));
    return {
      showId: show.id,
      staleAt: over,
      plan: {
        hidden: true,
        title: `Show ${day.toLowerCase()}`,
        place: 'Unlock to see your plan.',
        seat: null,
        ...still,
        times: [],
        foot: '',
        button: 'Unlock Showbook',
      },
    };
  }
  return {
    showId: show.id,
    staleAt,
    plan: {
      hidden: false,
      title: show.title,
      place: [playsAt(show), isVenuePlaceholder(show.venue.city) ? null : show.venue.city].filter(Boolean).join(' · '),
      seat: show.seat ? seatLabel(show.seat) : null,
      ...moment,
      times: [
        { label: 'Doors', value: formatClockTime(clock?.doors) },
        { label: 'Show', value: formatClockTime(clock?.start) },
        { label: 'Ends', value: formatClockTime(clock?.ends) },
      ].filter((time) => time.value),
      foot: offline ? 'Plan saved offline' : (zoneWord(clock?.timeZone, first) ?? 'Venue time'),
      button: show.ticketUrl ? 'Open tickets' : 'Open show',
    },
  };
}

/**
 * The one show to put there. Two on one day: the first, until it has started
 * and nobody knows when it ends, and then the next.
 */
export function nextLivePlan(shows: LiveShow[], options: { now?: number; hidden?: boolean; offline?: boolean } = {}): LiveActivityPlan | null {
  const first = (show: LiveShow) => show.clock?.doorsAt ?? show.clock?.startsAt ?? '';
  const plans = [...shows]
    .sort((a, b) => first(a).localeCompare(first(b)))
    .flatMap((show) => livePlan(show, options) ?? []);
  const open = (show: LiveShow) => showNight(show, options.now).lead === 'Started';
  const byId = new Map(shows.map((show) => [show.id, show]));
  return plans.find(({ showId }) => !open(byId.get(showId)!)) ?? plans.at(-1) ?? null;
}
