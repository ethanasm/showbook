import type { CopyState } from '../hooks/useCatchUp';
import { hasShowDayArrived, parseLocalDate, SHOW_DAY_ROLLOVER_HOUR, TONIGHT_FROM_HOUR } from './dates';
import { ATTENDANCE_LABELS, type Attendance } from '../constants/states';
import { isVenuePlaceholder } from './format';
import { formatClockTime, formatPerformanceDay } from './performance-label';
import { mergePlan, planValues, type PlanValues } from './show-plan';
import { addDays, instantInZone, isTimeZone } from './venue-time';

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
  /** The zone itself, to work a time out on the phone. Missing from older saved copies. */
  timeZone?: string | null;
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
  attendance?: Attendance | null;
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

  const cancelled = show.ticketStatus === 'cancelled' || show.schedule === 'cancelled';
  if (show.state === 'past') {
    return at('past', 'archive', '', '', show.attendance ? ATTENDANCE_LABELS[show.attendance] : show.ticketStatus === 'cancelled' ? 'Cancelled' : null);
  }
  if (cancelled) return at('cancelled', 'archive', 'Cancelled', '', 'Cancelled');
  if (show.schedule === 'postponed') return at('postponed', 'archive', 'Awaiting a date', '', 'Postponed');

  // Below zero until `overAt`: a festival's later days.
  const ahead = days === null || days > 1 ? null : days === 1 ? 'Tomorrow' : days === 0 || lastDay === date ? 'Today' : 'On now';
  const until = days === null ? 'Date TBD' : (ahead ?? `${days} days to go`);
  const moved = show.schedule === 'rescheduled' ? 'Rescheduled' : null;
  if (show.state === 'watching') return at('watching', 'daily', overAt !== null && now >= overAt ? 'Date passed' : until, '', moved);
  if (date === null || dayStart === null || overAt === null) return at('ahead', 'daily', until, '', moved);
  if (now >= overAt) return at('past', 'archive');
  if (now < dayStart) return at('ahead', 'daily', until, '', moved);

  const startsAt = ms(clock?.startsAt) ?? atTime(date, clock?.start);
  const endsAt = ms(clock?.endsAt);
  // A festival's doors, start and end are its first day's, and it goes on after them.
  if (lastDay !== date && now >= Math.min(dayStart + DAY_MS, endsAt ?? Infinity)) return at('live', 'night', 'On now', '', 'On now');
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

/** What to do about the ticket before leaving for the show. */
export const ENTRY_WORDS = {
  row: 'Get ready for entry',
  sub: 'Check ticket access before leaving',
  title: 'Before leaving',
  text: 'Open your official ticket while you’re online. Save it to your phone’s wallet if the seller allows it.',
  email: 'Add venue email',
  emailSub: 'For doors and entry instructions',
} as const;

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

/** The line over a copy of the show that may be out of date. */
export function savedCopyLine(
  savedAt: number | undefined,
  copy: Exclude<CopyState, 'current'>,
  show: Pick<ShowNightInput, 'date' | 'clock'>,
  now: number = Date.now(),
): string {
  const saved = savedAt ? `Plan saved at ${venueStamp(new Date(savedAt).toISOString(), show, now)}` : null;
  return (copy === 'offline' ? ['Offline', saved] : [saved, copy === 'checking' ? 'Checking for changes' : "Couldn't check for changes"]).filter(Boolean).join(' · ');
}

/** "Sat, Feb 20 · 7 PM PT", or "Fri, Aug 9 – Sun, Aug 11, 2024" for a festival. */
export function ticketDate(
  show: Pick<ShowNightInput, 'date' | 'endDate' | 'clock'>,
  { withYear = false, now = Date.now() }: { withYear?: boolean; now?: number } = {},
): string {
  if (!show.date) return 'Date TBD';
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

/**
 * A time as people type it, as HH:MM: "6:30", "630pm", "18:30", "7". A bare
 * hour is the evening's; `late` is for when a show ends, where "1" is 1 AM.
 * Null when it isn't a time.
 */
export function readClockTime(text: string, { late = false }: { late?: boolean } = {}): string | null {
  const match = /^(\d{1,2})(?:[:.]?(\d{2}))?\s*([ap])?\.?m?\.?$/i.exec(text.trim());
  if (!match) return null;
  let hour = Number(match[1]);
  const half = match[3]?.toLowerCase();
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === 'p' ? 12 : 0);
  } else if (!match[1]!.startsWith('0') && hour <= 12) {
    hour = late && (hour === 12 || hour < 6) ? hour % 12 : (hour % 12) + 12;
  }
  const minute = Number(match[2] ?? 0);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export interface PlanInput {
  /** The show's date when the form was filled in: the times are for that day. */
  forDate?: string | null;
  /** What the form showed when it opened, so a field left alone doesn't undo a newer change. */
  was?: Partial<PlanValues>;
  /** Left out when a listing says it. */
  start?: string | null;
  doors: string | null;
  ends: string | null;
  entrance: string | null;
  entryNotes: string | null;
}

type SavedPlan = Omit<PlanInput, 'start' | 'forDate' | 'was'>;

/** What `shows.setPlan` will answer, for a phone that saves it later. */
export function withPlan<
  S extends Pick<ShowNightInput, 'date' | 'clock'> & { plan?: (SavedPlan & { updatedAt: string }) | null },
>(
  show: S,
  { forDate, was, ...sent }: PlanInput,
  now: number = Date.now(),
): Omit<S, 'clock' | 'plan'> & { clock: ShowClock | null; plan: SavedPlan & { updatedAt: string } } {
  const updatedAt = new Date(now).toISOString();
  const { start: merged, ...input } = mergePlan(planValues(show), sent, was).values;
  const ownStart = sent.start === undefined ? undefined : merged;
  if (forDate !== undefined && forDate !== show.date) {
    const { doors = null, ends = null } = show.plan ?? {};
    return { ...show, clock: show.clock ?? null, plan: { ...input, doors, ends, updatedAt } };
  }
  const plan: SavedPlan = input;
  const { date } = show;
  const old = show.clock;
  const start = ownStart === undefined ? (old?.start ?? null) : ownStart;
  const dayStart = ms(old?.dayStartsAt);
  const timeZone = isTimeZone(old?.timeZone) ? old.timeZone : null;
  const at = (time: string | null, nextDay = false) =>
    time && date && timeZone
      ? instantInZone(nextDay ? addDays(date, 1) : date, time, timeZone).toISOString()
      : time && dayStart !== null
        ? new Date(dayStart + (nextDay ? DAY_MS : 0) + (Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))) * 60_000).toISOString()
        : null;
  // An end that wasn't ours came from the listing, and stays.
  const keepEnd = !plan.ends && !show.plan?.ends;
  const endsAt = keepEnd ? (old?.endsAt ?? null) : at(plan.ends, plan.ends !== null && plan.ends <= (start ?? '12:00'));
  const overAt = old?.overAt ?? null;
  const clock: ShowClock | null = date
    ? {
        zone: old?.zone ?? null,
        timeZone: old?.timeZone ?? null,
        start,
        doors: plan.doors,
        ends: keepEnd ? (old?.ends ?? null) : plan.ends,
        dayStartsAt: old?.dayStartsAt ?? null,
        doorsAt: at(plan.doors),
        startsAt: at(start),
        endsAt,
        overAt: endsAt && overAt && endsAt > overAt ? endsAt : overAt,
      }
    : null;
  return { ...show, clock, plan: { ...plan, updatedAt } };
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

/** A stage with an address of its own. */
export interface StagePlace {
  name: string;
  address: string;
}

/**
 * Where a show really is. A company that plays on somebody else's stage has an
 * address of its own, which is the wrong place to send anyone. A room inside
 * the company's building has no address and isn't a place to look up.
 */
export function placeOf<V extends { city?: string | null; name: string }>(venue: V, stage: StagePlace | null | undefined): V | { name: string; city: string | null } {
  return stage ? { name: `${stage.name}, ${stage.address}`, city: venue.city ?? null } : venue;
}

/** The name to go by for where a show is: its stage, or else its venue. */
export const playsAt = (show: { venue: { name: string }; place?: StagePlace | null }): string => show.place?.name ?? show.venue.name;

/** Who to name beside the stage, when that isn't the venue itself. */
export const presenterOf = (show: { venue: { name: string }; place?: StagePlace | null }): string | null =>
  show.place && show.place.name !== show.venue.name ? show.venue.name : null;

/**
 * Says where the shows are that a map leaves out. A stage has an address and
 * no coordinates, and its presenter's pin would send people to the wrong place.
 */
export function offMapNote(shows: readonly { headlinerName: string | null; place?: StagePlace | null }[]): string | null {
  const stages = new Set(shows.flatMap((s) => s.place?.name ?? []));
  if (stages.size === 0) return null;
  const which = shows.length === 1 ? (shows[0]!.headlinerName ?? '1 show') : `${shows.length.toLocaleString()} shows`;
  const verb = shows.length === 1 ? 'is' : 'are';
  return stages.size === 1
    ? `${which} ${verb} at ${[...stages][0]}, which isn’t on the map.`
    : `${which} ${verb} on stages that aren’t on the map.`;
}

const SOURCE_NAMES: Record<string, string> = { ticketmaster: 'Ticketmaster' };

/** Where the times on a show's evening came from: two lines, and every source behind them. */
export function eveningSource(
  show: Pick<ShowNightInput, 'date' | 'clock'> & {
    plan: { doors: string | null; ends: string | null; entrance: string | null; entryNotes: string | null; updatedAt: string } | null;
    listing: { source: string; checkedAt: string } | null;
    /** The venue's email kept on the show. */
    email?: { savedAt: Date | string | null; gave?: { doors: boolean; entrance: boolean } };
  },
  now: number = Date.now(),
): { title: string; sub: string; sources: { label: string; text: string }[] } {
  const { plan, listing, clock } = show;
  // Saving the email wrote the plan at that very instant. An edit since is the person's.
  const fromEmail = Boolean(plan && show.email?.savedAt && Date.parse(plan.updatedAt) === new Date(show.email.savedAt).getTime());
  const theirs = { doors: fromEmail && (show.email!.gave?.doors ?? true) && plan!.doors, entrance: fromEmail && (show.email!.gave?.entrance ?? true) && plan!.entrance };
  const edited = plan && (plan.doors || plan.ends || plan.entrance || plan.entryNotes) ? `${fromEmail ? 'Venue email' : 'Edited by you'} · ${venueStamp(plan.updatedAt, show, now)}` : null;
  const checked = listing && `${SOURCE_NAMES[listing.source] ?? 'Venue website'} · Checked ${venueStamp(listing.checkedAt, show, now)}`;
  const start = clock?.start ? (checked ?? 'From your ticket or your own entry') : null;
  const sources = [
    ...(start ? [{ label: 'Start', text: start }] : []),
    ...(edited && fromEmail
      ? [
          { label: [theirs.doors && 'Doors', theirs.entrance && 'Entrance'].filter(Boolean).join(', '), text: edited },
          { label: [!theirs.doors && plan!.doors && 'Doors', !theirs.entrance && plan!.entrance && 'Entrance', plan!.ends && 'End', plan!.entryNotes && 'Notes'].filter(Boolean).join(', '), text: 'Your own entry' },
        ].filter(({ label }) => label)
      : edited
        ? [{ label: [plan!.doors && 'Doors', plan!.ends && 'End', plan!.entrance && 'Entrance', plan!.entryNotes && 'Notes'].filter(Boolean).join(', '), text: edited }]
        : []),
  ];
  if (edited) return { title: theirs.doors || theirs.entrance ? 'From the venue' : 'Your schedule', sub: edited, sources };
  if (checked && start) return { title: 'Event timing', sub: start, sources };
  return { title: 'Entry details pending', sub: start ?? 'No times confirmed yet', sources };
}

/** What is added to a show's note afterwards. The device makes the id once and sends it with every retry. */
export interface Memory {
  id: string;
  text: string;
}

/** A show's note with a memory added below it, once per id. */
export function withMemory(
  show: { notes?: string | null; memoryIds?: string[] | null },
  { id, text }: Memory,
): { notes: string | null; memoryIds: string[] } {
  const ids = show.memoryIds ?? [];
  if (ids.includes(id)) return { notes: show.notes ?? null, memoryIds: ids };
  const old = (show.notes ?? '').trimEnd();
  return { notes: old ? `${old}\n\n${text.trim()}` : text.trim(), memoryIds: [...ids, id] };
}
