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
  const month = MONTHS[Number(m[2]) - 1];
  if (!month) return TBD;
  const day = String(Number(m[3]));
  return { top: month, bottom: day, accessibilityLabel: `${month} ${day}` };
}
