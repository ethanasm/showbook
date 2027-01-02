/**
 * Dates and words for announcements: the day one files under, and the text
 * of its sheet and its rows on the artist and venue screens. The Discover
 * feed's own sections and rows are in `packages/shared/src/discover-sections.ts`.
 */

import { onSaleDay, performanceCount } from '@showbook/shared';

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
  /** The venue's, for the day a sale opens. */
  timeZone?: string | null;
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

function saleLabel({ onSaleDate, timeZone }: RowTextInput): string {
  const day = onSaleDate ? onSaleDay(onSaleDate, timeZone) : null;
  return day ? formatShortDay(day) : '';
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
    const day = saleLabel(item);
    if (day) detail = `on sale ${day}`;
  }
  return { status, tone, detail };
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
  const sale = saleLabel(item);
  if (!sale) return day;
  if (item.onSaleStatus === 'on_sale') return `${day}, on sale since ${sale}`;
  if (item.onSaleStatus === 'presale' || item.onSaleStatus === 'announced') {
    return `${day}, on sale ${sale}`;
  }
  return day;
}
