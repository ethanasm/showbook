import { hasShowDayArrived, parseLocalDate, SHOW_DAY_ROLLOVER_HOUR, TONIGHT_FROM_HOUR } from './dates';
import { isVenuePlaceholder } from './format';
import { formatClockTime, formatPerformanceDay } from './performance-label';

/**
 * Where a show is in its life, and how its ticket looks: the yellow daily
 * ticket, the wide show-day photo, or the neutral one in the logbook.
 *
 * The server works the venue's clock out as instants (`showClock` in the API),
 * so a phone only compares them. That holds offline and in another time zone.
 */

export interface ShowClock {
  /** What follows a time at the venue: "PT". Null when its zone isn't known. */
  zone: string | null;
  /** HH:MM at the venue. Null when nobody has confirmed it. */
  start: string | null;
  doors: string | null;
  ends: string | null;
  /** ISO instants. All null when the zone isn't known. */
  dayStartsAt: string | null;
  doorsAt: string | null;
  startsAt: string | null;
  endsAt: string | null;
  /** When it stops being tonight's: 4 AM the morning after, or its known end if later. */
  overAt: string | null;
}

export type ShowPhase =
  | 'watching'
  | 'ahead'
  /** Its day, before the start, or all day when the start isn't known. */
  | 'today'
  | 'live'
  /** Over, but still on Home until `overAt`. */
  | 'wrap'
  | 'past'
  | 'postponed'
  | 'cancelled';

export interface ShowNight {
  phase: ShowPhase;
  look: 'daily' | 'night' | 'archive';
  /** The word in the corner of the ticket. Null: the show's ordinary status. */
  tag: string | null;
  /** The large words on the stub, and the small ones under them. */
  lead: string;
  hint: string;
  /** Whole days until it, on the venue's calendar. Null without a date. */
  days: number | null;
}

export interface ShowNightInput {
  state: 'past' | 'ticketed' | 'watching';
  kind: string;
  date: string | null;
  endDate?: string | null;
  ticketStatus?: 'sold_out' | 'cancelled' | null;
  /** What the listing says since, when it says more than the date. */
  schedule?: 'cancelled' | 'postponed' | 'rescheduled' | null;
  clock?: ShowClock | null;
}

const DAY_MS = 86_400_000;

/** "42m", "2h 5m", "3h". Counted up, so it never reads 0m before the moment. */
export function formatWait(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours}h` : '', rest ? `${rest}m` : ''].filter(Boolean).join(' ');
}

/** "7 PM PT". Empty when the time isn't known. */
export function venueTime(time: string | null | undefined, zone: string | null | undefined): string {
  return [formatClockTime(time), formatClockTime(time) && zone].filter(Boolean).join(' ');
}

/** A seat whose ranges don't break over two lines: "14–15". */
export function seatLabel(seat: string): string {
  return seat.replace(/(\d)([-–])(?=\d)/g, '$1\u2060$2\u2060');
}

const ms = (iso: string | null | undefined): number | null => (iso ? Date.parse(iso) : null);

/** The reader's own clock, for a venue whose zone isn't known. */
function onDevice(date: string, hour: number, minute = 0): number {
  return new Date(parseLocalDate(date)).setHours(hour, minute, 0, 0);
}

const atTime = (date: string, time: string | null | undefined): number | null =>
  time ? onDevice(date, Number(time.slice(0, 2)), Number(time.slice(3, 5))) : null;

export function showNight(show: ShowNightInput, now: number = Date.now()): ShowNight {
  const { clock, date } = show;
  const lastDay = show.endDate && date && show.endDate > date ? show.endDate : date;

  const dayStart = date ? (ms(clock?.dayStartsAt) ?? onDevice(date, 0)) : null;
  const overAt = lastDay ? (ms(clock?.overAt) ?? onDevice(lastDay, 24 + SHOW_DAY_ROLLOVER_HOUR)) : null;
  // Calendar days: how far the venue's wall clock is from UTC on that day.
  const shift = date && dayStart !== null ? Date.parse(`${date}T00:00:00Z`) - dayStart : 0;
  const days = dayStart === null ? null : (dayStart + shift) / DAY_MS - Math.floor((now + shift) / DAY_MS);

  const at = (phase: ShowPhase, look: ShowNight['look'], lead = '', hint = '', tag: string | null = null): ShowNight =>
    ({ phase, look, tag, lead, hint, days });

  if (show.state === 'past') return at('past', 'archive');
  if (show.ticketStatus === 'cancelled' || show.schedule === 'cancelled') return at('cancelled', 'archive', 'Cancelled', '', 'Cancelled');
  if (show.schedule === 'postponed') return at('postponed', 'archive', 'Awaiting a date', '', 'Postponed');

  const ahead = days === null || days > 1 ? null : days === 1 ? 'Tomorrow' : 'Today';
  const until = days === null ? 'Date to come' : (ahead ?? `${days} days to go`);
  if (show.state === 'watching') return at('watching', 'daily', until);
  if (date === null || dayStart === null || overAt === null) return at('ahead', 'daily', until);
  if (now >= overAt) return at('past', 'archive');
  if (now < dayStart) return at('ahead', 'daily', until);

  // A festival's doors and start are its first day's.
  if (lastDay !== date && now >= dayStart + DAY_MS) return at('live', 'night', 'On now', '', 'On now');

  const startsAt = ms(clock?.startsAt) ?? atTime(date, clock?.start);
  const endsAt = ms(clock?.endsAt);
  const doorsAt = ms(clock?.doorsAt) ?? atTime(date, clock?.doors);
  const evening = (startsAt ?? now) - dayStart >= TONIGHT_FROM_HOUR * 3_600_000;
  const day = evening ? 'Tonight' : 'Today';
  const zone = clock?.zone;

  if (endsAt !== null && now >= endsAt) return at('wrap', 'archive', 'Show ended', 'Thanks for coming', 'Show ended');
  if (startsAt !== null && now >= startsAt) {
    return endsAt !== null
      ? at('live', 'night', 'Live now', `Ends ${venueTime(clock?.ends, zone)}`, day)
      : at('live', 'night', 'Started', venueTime(clock?.start, zone), day);
  }
  if (doorsAt !== null && now < doorsAt) return at('today', 'night', formatWait(doorsAt - now), 'Until doors', day);
  if (doorsAt !== null && startsAt !== null) return at('today', 'night', 'Doors open', `Starts ${venueTime(clock?.start, zone)}`, day);
  return at('today', 'night', day, startsAt === null ? 'Time not confirmed' : 'Venue time', day);
}

/** Whether the "you were there" actions make sense yet: its first day has come, by the venue's clock. */
export function showDayArrived(show: Pick<ShowNightInput, 'date' | 'clock'>, now: number = Date.now()): boolean {
  const start = ms(show.clock?.dayStartsAt);
  return start === null ? hasShowDayArrived(show.date, now) : now >= start;
}

/** An instant on the venue's clock: "5:34 PM PT" on the same day, "Feb 19, 8:10 PM PT" on another. */
export function venueStamp(iso: string, show: Pick<ShowNightInput, 'date' | 'clock'>, now: number = Date.now()): string {
  const start = ms(show.clock?.dayStartsAt);
  const shift = show.date && start !== null ? Date.parse(`${show.date}T00:00:00Z`) - start : -new Date(iso).getTimezoneOffset() * 60_000;
  const at = new Date(Date.parse(iso) + shift);
  const today = new Date(now + shift).toISOString().slice(0, 10);
  const time = venueTime(at.toISOString().slice(11, 16), start === null ? null : show.clock?.zone);
  return at.toISOString().slice(0, 10) === today
    ? time
    : `${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}, ${time}`;
}

/** "Sat, Feb 20 · 7 PM PT", or "Fri, Aug 9 – Sun, Aug 11, 2024" for a festival. */
export function ticketDate(
  show: Pick<ShowNightInput, 'date' | 'endDate' | 'clock'>,
  { withYear = false, now = Date.now() }: { withYear?: boolean; now?: number } = {},
): string {
  if (!show.date) return 'Date to come';
  const thisYear = withYear ? '' : String(new Date(now).getFullYear());
  const { date, endDate } = show;
  if (endDate && endDate > date) {
    return `${formatPerformanceDay(date, date.slice(0, 4) === endDate.slice(0, 4) ? date.slice(0, 4) : '')} – ${formatPerformanceDay(endDate, thisYear)}`;
  }
  return [formatPerformanceDay(date, thisYear), venueTime(show.clock?.start, show.clock?.zone)].filter(Boolean).join(' · ');
}

/** Why the times can't be saved as they are, or null. */
export function planProblem({ start, doors }: { start?: string | null; doors?: string | null }): string | null {
  return start && doors && doors > start ? `Doors open before the show starts at ${formatClockTime(start)}.` : null;
}

/** A route to the venue in the reader's maps app. */
export function directionsUrl(venue: {
  name: string;
  city?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  googlePlaceId?: string | null;
}): string {
  const named = [venue.name, isVenuePlaceholder(venue.city) ? null : venue.city].filter(Boolean).join(', ');
  const point = venue.latitude != null && venue.longitude != null ? `${venue.latitude},${venue.longitude}` : null;
  const query = new URLSearchParams({ api: '1', destination: venue.googlePlaceId ? named : (point ?? named) });
  if (venue.googlePlaceId) query.set('destination_place_id', venue.googlePlaceId);
  return `https://www.google.com/maps/dir/?${query}`;
}

const SOURCE_NAMES: Record<string, string> = { ticketmaster: 'Ticketmaster' };

/** Where the times on a show's evening came from: two lines, and every source behind them. */
export function eveningSource(
  show: Pick<ShowNightInput, 'date' | 'clock'> & {
    plan: { doors: string | null; ends: string | null; entrance: string | null; entryNotes: string | null; updatedAt: string } | null;
    listing: { source: string; checkedAt: string } | null;
  },
  now: number = Date.now(),
): { title: string; sub: string; sources: { label: string; text: string }[] } {
  const { plan, listing, clock } = show;
  const edited = plan && (plan.doors || plan.ends || plan.entrance || plan.entryNotes) ? `Edited by you · ${venueStamp(plan.updatedAt, show, now)}` : null;
  const checked = listing && `${SOURCE_NAMES[listing.source] ?? 'Venue website'} · Checked ${venueStamp(listing.checkedAt, show, now)}`;
  const start = clock?.start ? (checked ?? 'From your ticket or your own entry') : null;
  const sources = [
    ...(start ? [{ label: 'Start', text: start }] : []),
    ...(edited ? [{ label: [plan!.doors && 'Doors', plan!.ends && 'End', plan!.entrance && 'Entrance', plan!.entryNotes && 'Notes'].filter(Boolean).join(', '), text: edited }] : []),
  ];
  if (edited) return { title: 'Your schedule', sub: edited, sources };
  if (checked && start) return { title: 'Event timing', sub: start, sources };
  return { title: 'Entry details pending', sub: start ?? 'No times confirmed yet', sources };
}
