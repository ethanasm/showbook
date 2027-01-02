/**
 * How the Discover feed is laid out, shared by web and mobile: productions
 * with several dates first, then one section per day, or only the day picked
 * in the strip above it. And the words on a row's last line.
 */

import { effectiveShowDate, runDates } from './discover-feed';
import { reviewDay, reviewTime } from './import-review';
import { todayInTimeZone } from './utils/add-show-timing';
import { performanceCount } from './utils/performance-label';
import { isTimeZone } from './utils/venue-time';

export const PRODUCTIONS = 'productions';
/** How many productions show before "Show all": the dated shows stay in reach. */
export const PRODUCTIONS_SHOWN = 3;

interface Dated {
  kind: string;
  showDate: string;
  runStartDate?: string | null;
  runEndDate?: string | null;
  performanceDates?: string[] | null;
  /** Only for a production read from the venue's own website. */
  listing?: { performances: number; room: string | null };
}

/** A play on for several dates, rather than an act's few nights. */
export function isProduction(a: Dated): boolean {
  return runDates(a) !== null && (a.kind === 'theatre' || a.listing !== undefined);
}

/** The dates a run still has, or null when its source gives only the first and last. */
function datesLeft(a: Dated, today: string): string[] | null {
  if (!runDates(a) || !a.performanceDates?.length) return null;
  return a.performanceDates.filter((date) => date >= today).sort();
}

/** The next day it is on. Today for a run under way whose dates we don't know. */
export function nextDay(a: Dated, today: string): string {
  return datesLeft(a, today)?.[0] ?? effectiveShowDate(a.showDate, today);
}

/** Whether it is on that day. A run whose dates we don't know may be, between its first and last. */
export function isOnDay(a: Dated, day: string): boolean {
  const run = runDates(a);
  if (!run) return a.showDate === day;
  if (a.performanceDates?.length) return a.performanceDates.includes(day);
  return run.start <= day && day <= run.end;
}

export interface FeedSection<T> {
  /** `PRODUCTIONS`, or the day. */
  key: string;
  items: T[];
}

/**
 * The feed in sections, each keeping the order its rows came in. With a day
 * picked there is one section, of what is on that day.
 */
export function feedSections<T extends Dated>(
  items: readonly T[],
  today: string,
  day: string | null = null,
  latestFirst = false,
): FeedSection<T>[] {
  if (day !== null) {
    const on = items.filter((item) => isOnDay(item, day));
    return on.length > 0 ? [{ key: day, items: on }] : [];
  }
  const productions = items.filter(isProduction);
  const byDay = new Map<string, T[]>();
  for (const item of items) {
    if (isProduction(item)) continue;
    const key = nextDay(item, today);
    const rows = byDay.get(key);
    if (rows) rows.push(item);
    else byDay.set(key, [item]);
  }
  const days = [...byDay.keys()].sort();
  if (latestFirst) days.reverse();
  return [
    ...(productions.length > 0 ? [{ key: PRODUCTIONS, items: productions }] : []),
    ...days.map((key) => ({ key, items: byDay.get(key)! })),
  ];
}

/**
 * The days on the strip: the next ones with something on. A day picked in the
 * calendar takes the last place when it isn't among them.
 */
export function stripDays(
  items: readonly Dated[],
  today: string,
  picked: string | null,
  count: number,
): string[] {
  const days = new Set<string>();
  for (const item of items) {
    const left = datesLeft(item, today);
    if (left) for (const date of left) days.add(date);
    // A run under way may not be on today, so it doesn't promise a show then.
    else if (item.showDate >= today) days.add(item.showDate);
  }
  const next = [...days].sort().slice(0, count);
  if (picked === null || next.includes(picked)) return next;
  return [...next.slice(0, count - 1), picked].sort();
}

/** A day from the address, or kept from earlier: null when it isn't one or has passed. */
export function pickedDay(raw: string | null | undefined, today: string): string | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || raw < today) return null;
  const at = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(raw) ? raw : null;
}

const utc = (day: string, options: Intl.DateTimeFormatOptions): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });

/** A day on the strip: "Today" or "Sat", over "13". `label` is what a screen reader says. */
export function stripDayWords(day: string, today: string): { top: string; num: string; label: string } {
  const top = day === today ? 'Today' : utc(day, { weekday: 'short' });
  const num = String(Number(day.slice(8)));
  return { top, num, label: `${top} ${num}, ${utc(day, { weekday: 'long', month: 'long', day: 'numeric' })}` };
}

/** "Sat, Feb 6, 2027" */
export const feedDayHeading = reviewDay;

/** "Feb 19 – Mar 21, 2027", with the first year too when they differ. */
export function runRangeWords(start: string, end: string): string {
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${utc(start, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })} – ${utc(end, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

export type FeedTone = 'positive' | 'accent' | 'danger' | 'neutral';

export interface FeedRowInput extends Dated {
  onSaleStatus: 'announced' | 'presale' | 'on_sale' | 'sold_out' | 'cancelled';
  onSaleDate?: string | Date | null;
  /** When it starts at the venue, "20:00". Missing when that isn't known. */
  startTime?: string | null;
  timeZone?: string | null;
  venue?: { timeZone?: string | null };
}

const STATUS: Record<FeedRowInput['onSaleStatus'], [string, FeedTone]> = {
  announced: ['Announced', 'neutral'],
  presale: ['Presale', 'accent'],
  on_sale: ['On sale', 'positive'],
  sold_out: ['Sold out', 'danger'],
  cancelled: ['Cancelled', 'danger'],
};

const KIND: Record<string, string> = {
  concert: 'Concert',
  comedy: 'Comedy',
  theatre: 'Theatre',
  festival: 'Festival',
  sports: 'Sports',
  film: 'Film',
};

/** Where the venue's zone isn't known. A sale by day or evening is the same day across the US. */
const USUAL_ZONE = 'America/New_York';

/** The day tickets go on sale, by the venue's clock. Null when it can't be read. */
export function onSaleDay(at: string | Date, timeZone: string | null | undefined): string | null {
  if (typeof at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return null;
  return todayInTimeZone(isTimeZone(timeZone) ? timeZone : USUAL_ZONE, when);
}

/** When tickets go on sale, if that is still to come: "Feb 5", or "today". */
function saleAhead(a: FeedRowInput, today: string): string | null {
  if (!a.onSaleDate || (a.onSaleStatus !== 'announced' && a.onSaleStatus !== 'presale')) return null;
  const day = onSaleDay(a.onSaleDate, a.timeZone ?? a.venue?.timeZone);
  if (day === null || day < today) return null;
  if (day === today) return 'today';
  return utc(day, { month: 'short', day: 'numeric', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) });
}

/**
 * A row's last line: the words in color, then the rest.
 *   a show          "On sale · 8 PM PT", "Sale Feb 5 · Show 7 PM PT"
 *   without a time  "On sale · Concert"
 *   a few nights    "On sale · 3 dates"
 *   a production    "Feb 19 – Mar 21, 2027 · 17 performances", or "· Run only"
 *                   when the dates in between aren't known
 * `unsaid` is the status when only the color gives it, for a screen reader.
 */
export function feedRowWords(
  a: FeedRowInput,
  today: string,
): { lead: string; tone: FeedTone; rest: string; unsaid?: string } {
  const [status, statusTone] = STATUS[a.onSaleStatus];
  const ahead = saleAhead(a, today);
  const sale = !ahead ? status : a.onSaleStatus === 'presale' ? `Presale, sale ${ahead}` : `Sale ${ahead}`;
  const tone = ahead ? 'accent' : statusTone;

  const run = runDates(a);
  const left = datesLeft(a, today)?.length ?? 0;
  // The last night of a few is a show like any other.
  if (!run || (left === 1 && !isProduction(a))) {
    const time = a.startTime ? reviewTime(a.startTime, a.timeZone ?? null) : null;
    return { lead: sale, tone, rest: time ? (ahead ? `Show ${time}` : time) : (KIND[a.kind] ?? 'Show') };
  }
  const count = a.listing
    ? performanceCount(a.listing.performances)
    : left > 0
      ? `${left} ${left === 1 ? 'date' : 'dates'}`
      : null;
  if (!isProduction(a)) return { lead: sale, tone, rest: count ?? runRangeWords(run.start, run.end) };
  const range = runRangeWords(run.start, run.end);
  return a.onSaleStatus === 'on_sale'
    ? { lead: range, tone, rest: count ?? 'Run only', unsaid: status }
    : { lead: sale, tone, rest: [range, count].filter(Boolean).join(' · ') };
}

/**
 * The dates a row still has to give when no day heading stands above it: one
 * day, or a run's first and last. Null when `feedRowWords` gives them already.
 */
export function unsaidDates(a: Dated, today: string): { start: string; end: string } | null {
  if (isProduction(a)) return null;
  const run = runDates(a);
  if (!run) return { start: a.showDate, end: a.showDate };
  const left = datesLeft(a, today);
  if (!left?.length) return null;
  return left.length === 1 ? { start: left[0]!, end: left[0]! } : run;
}
