/**
 * Pure text for the Datebook date tile (`components/design-system/DateTile`).
 * Mirrors the web `DateTile`: a short month over the unpadded day, or "TBD"
 * over "?" when the date is to be announced or can't be read.
 */

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export interface DateTileParts {
  top: string;
  bottom: string;
  accessibilityLabel: string;
}

const TBD: DateTileParts = {
  top: 'TBD',
  bottom: '?',
  accessibilityLabel: 'Date to be announced',
};

/** `date` is an ISO calendar date (YYYY-MM-DD, or a longer ISO string). */
export function dateTileParts(date: string | null | undefined, tbd = false): DateTileParts {
  if (tbd) return TBD;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '');
  if (!m) return TBD;
  const monthIndex = Number(m[2]) - 1;
  const month = MONTHS[monthIndex];
  if (!month) return TBD;
  // The day must exist in that month (and year): 2027-01-00 and 2027-02-30
  // are unreadable, not "Jan 0" / "Feb 30".
  const dayNumber = Number(m[3]);
  const daysInMonth = new Date(Date.UTC(Number(m[1]), monthIndex + 1, 0)).getUTCDate();
  if (dayNumber < 1 || dayNumber > daysInMonth) return TBD;
  const day = String(dayNumber);
  return { top: month, bottom: day, accessibilityLabel: `${month} ${day}` };
}
