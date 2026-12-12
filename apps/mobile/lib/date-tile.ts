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

/**
 * `date` is a calendar date, `YYYY-MM-DD`, as show dates are stored. A
 * longer ISO string is read by its first ten characters as written, with
 * no time-zone conversion (the web `DateTile` does the same), so
 * `2027-02-07T03:00:00Z` is Feb 7 even where that instant is Feb 6. Pass a
 * timestamp only if its written date is the one to show; otherwise convert
 * it to a local calendar date first.
 */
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

/**
 * Whether the tile can show this date, rather than TBD. Text built next to
 * a tile (a sheet subtitle, a row label) checks this so it never names a
 * day the tile refuses, like `2027-02-30` rolling over to Mar 2.
 */
export function isReadableTileDate(date: string | null | undefined): boolean {
  return dateTileParts(date) !== TBD;
}

/** Tile sides in pt: `md` 60, `sm` 44. */
export const DATE_TILE_SIZE = { md: 60, sm: 44 } as const;

/**
 * Largest Dynamic Type multiplier at which the tile's lines (their line
 * heights in pt at 1x) still fit its fixed side, rounded down to 0.01 and
 * never below 1. Used as the tile text's `maxFontSizeMultiplier`.
 */
export function dateTileMaxFontScale(side: number, lineHeights: readonly number[]): number {
  const total = lineHeights.reduce((sum, h) => sum + (Number.isFinite(h) && h > 0 ? h : 0), 0);
  if (!Number.isFinite(side) || side <= 0 || total <= 0) return 1;
  return Math.max(1, Math.floor((side / total) * 100) / 100);
}
