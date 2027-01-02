/**
 * Pure helpers for the Datebook Discover feed: day sections, the day strip
 * above the feed, and the text of an announcement row.
 *
 * The feed is grouped into one
 * section per calendar day under a heading ("Friday, December 11"); the day
 * strip (Today plus the next six days) jumps to the first section on or after
 * the day tapped. A multi-night run that is already under way files under
 * today rather than under the night it opened. Lives in `lib/` so the
 * branchy parts sit inside the mobile coverage gate; the screen only lays
 * the results out.
 */

import { performanceCount } from '@showbook/shared';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})/;

/** The local calendar day of `now` as YYYY-MM-DD. */
export function localIsoDay(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** YYYY-MM-DD → a Date at local noon (clear of DST edges), or null. */
function parseIsoDay(iso: string | null | undefined): Date | null {
  const m = ISO_DAY.exec(iso ?? '');
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** `iso` plus `days` calendar days, as YYYY-MM-DD. */
export function addDays(iso: string, days: number): string {
  const date = parseIsoDay(iso);
  if (!date) return iso;
  date.setDate(date.getDate() + days);
  return localIsoDay(date);
}

/** "Friday, December 11". Unreadable input comes back as "Date to be announced". */
export function formatDayHeading(iso: string): string {
  const date = parseIsoDay(iso);
  if (!date) return 'Date to be announced';
  return `${WEEKDAYS[date.getDay()]}, ${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** "Dec 11" for a calendar day, or '' when it can't be read. */
export function formatShortDay(iso: string | null | undefined): string {
  const date = parseIsoDay(iso);
  if (!date) return '';
  return `${MONTHS[date.getMonth()]!.slice(0, 3)} ${date.getDate()}`;
}

export interface DayKeyInput {
  showDate: string;
  runStartDate?: string | null;
  runEndDate?: string | null;
}

/**
 * The day an announcement files under. A run whose first night is behind us
 * but whose last night is today or later files under today; everything else
 * files under its show date. Unreadable dates file under `''` (sorted last).
 */
export function announcementDayKey(item: DayKeyInput, today: string): string {
  const m = ISO_DAY.exec(item.showDate ?? '');
  if (!m) return '';
  const show = m[0];
  const end = ISO_DAY.exec(item.runEndDate ?? '')?.[0];
  if (show < today && end && end >= today) return today;
  return show;
}

/** The date a ticket is added with. Empty for a run that names none of its nights: nobody knows which one it is. */
export function addFormDate(item: DayKeyInput & { performanceDates?: string[] | null }, today: string): string {
  return isRunItem(item) && !item.performanceDates?.length ? '' : announcementDayKey(item, today);
}

export interface DaySection<T> {
  /** YYYY-MM-DD, or '' for rows without a readable date. */
  key: string;
  heading: string;
  items: T[];
}

/**
 * Group rows into day sections in date order. Rows keep their feed order
 * within a day; undated rows land in a final "Date to be announced" section.
 */
export function groupByDay<T extends DayKeyInput>(
  items: readonly T[],
  today: string,
): DaySection<T>[] {
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const key = announcementDayKey(item, today);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(item);
    else buckets.set(key, [item]);
  }
  return [...buckets.keys()]
    .sort((a, b) => {
      if (a === b) return 0;
      if (a === '') return 1;
      if (b === '') return -1;
      return a < b ? -1 : 1;
    })
    .map((key) => ({
      key,
      heading: key === '' ? 'Date to be announced' : formatDayHeading(key),
      items: buckets.get(key)!,
    }));
}

/**
 * Index into `items` (after the same date ordering `groupByDay` applies) of
 * the first row on or after `day`, or -1 when nothing is that late. The
 * screen uses it to grow its render budget far enough to reach the day.
 */
export function firstIndexOnOrAfter<T extends DayKeyInput>(
  items: readonly T[],
  day: string,
  today: string,
): number {
  const ordered = groupByDay(items, today).flatMap((s) => s.items);
  return ordered.findIndex((item) => {
    const key = announcementDayKey(item, today);
    return key !== '' && key >= day;
  });
}

/** Key of the first section on or after `day`, or null. */
export function sectionKeyOnOrAfter(keys: readonly string[], day: string): string | null {
  for (const key of keys) {
    if (key !== '' && key >= day) return key;
  }
  return null;
}

export interface DayStripDay {
  iso: string;
  /** "Today", then the short weekday ("Sat"). */
  top: string;
  /** Day of the month ("12"). */
  day: string;
  /** "Today, Friday, December 11" / "Saturday, December 12". */
  accessibilityLabel: string;
  /** True when no row falls on or after this day, so a jump has nowhere to go. */
  disabled: boolean;
}

/** Today plus the next `count - 1` days, each marked jumpable or not. */
export function dayStripDays(
  today: string,
  sectionKeys: readonly string[],
  count = 7,
): DayStripDay[] {
  const days: DayStripDay[] = [];
  for (let i = 0; i < count; i++) {
    const iso = addDays(today, i);
    const date = parseIsoDay(iso);
    const heading = formatDayHeading(iso);
    days.push({
      iso,
      top: i === 0 ? 'Today' : (WEEKDAYS[date?.getDay() ?? 0] ?? '').slice(0, 3),
      day: date ? String(date.getDate()) : '?',
      accessibilityLabel: i === 0 ? `Today, ${heading}` : heading,
      disabled: sectionKeyOnOrAfter(sectionKeys, iso) === null,
    });
  }
  return days;
}

// ---------------------------------------------------------------------------
// Row text
// ---------------------------------------------------------------------------

export type OnSaleStatus = 'announced' | 'presale' | 'on_sale' | 'sold_out' | 'cancelled';

export const ON_SALE_LABEL: Record<OnSaleStatus, string> = {
  announced: 'Announced',
  presale: 'Presale',
  on_sale: 'On sale',
  sold_out: 'Sold out',
  cancelled: 'Cancelled',
};

/** Colour role for the status word: maps to `positive`, `accentStrong`, `danger` or `muted`. */
export type StatusTone = 'positive' | 'accent' | 'danger' | 'muted';

export const STATUS_TONE: Record<OnSaleStatus, StatusTone> = {
  announced: 'muted',
  presale: 'accent',
  on_sale: 'positive',
  sold_out: 'muted',
  cancelled: 'danger',
};

export interface RowTextInput extends DayKeyInput {
  onSaleStatus: OnSaleStatus;
  onSaleDate?: string | Date | null;
  support?: string[] | null;
  performanceDates?: string[] | null;
  /** Only for a production read from the venue's own website. */
  listing?: { performances: number; room: string | null };
  kind: string;
}

export interface RowStatusLine {
  status: string;
  tone: StatusTone;
  /** What follows the status word, or '' ("with Eliana Glass", "4 dates to Dec 15"). */
  detail: string;
}

function onSaleDay(value: string | Date | null | undefined): string {
  if (!value) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : formatShortDay(localIsoDay(value));
  }
  return formatShortDay(value);
}

/** True for a multi-night run (start and end both set and different). */
export function isRunItem(item: DayKeyInput): boolean {
  return Boolean(item.runStartDate && item.runEndDate && item.runStartDate !== item.runEndDate);
}

/**
 * The third line of a row: the status word, then the most useful detail. A
 * run shows its date count and last night; otherwise the support acts; a
 * presale or announced show with a future on-sale date shows that date.
 */
export function rowStatusLine(item: RowTextInput): RowStatusLine {
  const status = ON_SALE_LABEL[item.onSaleStatus] ?? 'Announced';
  const tone = STATUS_TONE[item.onSaleStatus] ?? 'muted';
  let detail = '';
  if (isRunItem(item)) {
    const count = item.performanceDates?.length ?? 0;
    const end = formatShortDay(item.runEndDate);
    if (item.listing) detail = `${performanceCount(item.listing.performances)} to ${end}`;
    else detail = count > 0 ? `${count} dates to ${end}` : `to ${end}`;
  } else if (item.support && item.support.length > 0) {
    detail = `with ${item.support.join(', ')}`;
  } else if (item.onSaleStatus === 'presale' || item.onSaleStatus === 'announced') {
    const day = onSaleDay(item.onSaleDate);
    if (day) detail = `on sale ${day}`;
  }
  return { status, tone, detail };
}

/**
 * A Discover row's last line: how it is selling, then the kind and, for a
 * run, how many dates are left. When it goes on sale shows only while that is
 * still to come.
 */
export function rowFactsLine(
  item: RowTextInput,
  today: string,
): { status: string; tone: StatusTone; facts: string } {
  const { status, tone } = rowStatusLine(item);
  const raw = item.onSaleDate;
  // A bare date is that day; a timestamp is the day it falls on here.
  const at = !raw ? null : typeof raw === 'string' && raw.length === 10 ? raw : new Date(raw);
  const saleDay =
    at instanceof Date ? (Number.isNaN(at.getTime()) ? '' : localIsoDay(at)) : (at ?? '');
  const ahead =
    saleDay >= today && (item.onSaleStatus === 'announced' || item.onSaleStatus === 'presale')
      ? saleDay === today
        ? 'today'
        : formatShortDay(saleDay)
      : '';
  const count = item.listing ? item.listing.performances : (item.performanceDates?.length ?? 0);
  return {
    status: !ahead ? status : item.onSaleStatus === 'announced' ? `On sale ${ahead}` : `${status}, on sale ${ahead}`,
    tone,
    facts: [
      kindNoun(item.kind),
      !isRunItem(item) || count === 0
        ? ''
        : item.listing
          ? performanceCount(count)
          : `${count} dates`,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

/** "May 28 – Jun 24" for a run (the en-dash is what the web specs look for). */
export function runRangeLabel(item: DayKeyInput): string {
  return `${formatShortDay(item.runStartDate ?? item.showDate)} – ${formatShortDay(item.runEndDate)}`;
}

const KIND_NOUN: Record<string, string> = {
  concert: 'Concert',
  comedy: 'Comedy',
  theatre: 'Theatre',
  festival: 'Festival',
  sports: 'Sports',
  film: 'Film',
};

/** The kind as a word: "Concert", "Theatre"; "Show" for anything else. */
export function kindNoun(kind: string): string {
  return KIND_NOUN[kind] ?? 'Show';
}

/** Sheet subtitle: "Concert at The Echo, Los Angeles". */
export function sheetSubtitle(kind: string, venueName: string, city: string | null | undefined): string {
  const noun = kindNoun(kind);
  const place = [venueName, city].filter((s) => s && s.trim() !== '').join(', ');
  return place ? `${noun} at ${place}` : noun;
}

/** "Fri, Dec 11", or a run's first and last night. Empty when the day can't be read. */
export function rowDate(item: DayKeyInput): string {
  if (isRunItem(item)) return runRangeLabel(item);
  const date = parseIsoDay(item.showDate);
  return date ? `${WEEKDAYS[date.getDay()]!.slice(0, 3)}, ${formatShortDay(item.showDate)}` : '';
}

/** Sheet date line: "Fri, Dec 11, on sale since Nov 30" / "Dec 12 – Dec 15, 4 dates". */
export function sheetDateLine(item: RowTextInput): string {
  if (isRunItem(item)) {
    const count = item.performanceDates?.length ?? 0;
    if (item.listing) return `${runRangeLabel(item)}, ${performanceCount(item.listing.performances)}`;
    return count > 0 ? `${runRangeLabel(item)}, ${count} dates` : runRangeLabel(item);
  }
  const day = rowDate(item) || 'Date to be announced';
  const sale = onSaleDay(item.onSaleDate);
  if (!sale) return day;
  if (item.onSaleStatus === 'on_sale') return `${day}, on sale since ${sale}`;
  if (item.onSaleStatus === 'presale' || item.onSaleStatus === 'announced') {
    return `${day}, on sale ${sale}`;
  }
  return day;
}
