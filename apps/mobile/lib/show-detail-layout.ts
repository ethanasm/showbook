/**
 * Pure helpers for show detail: which layout the screen takes for the width it
 * is given, and a few strings. No React Native imports, so the unit suite can
 * run them in Node.
 *
 * The layout follows the width of the view the screen is mounted in, not the
 * window: inside the Shows split view on a 1366pt iPad the detail pane is about
 * 850pt wide and takes `column`, while the same show pushed full screen takes
 * `split`.
 */

export type ShowDetailLayout = 'stacked' | 'column' | 'split';

/** Below this everything is full width. */
export const SHOW_DETAIL_COLUMN_MIN = 600;
/** From here up Overview's cards sit in two columns. */
export const SHOW_DETAIL_SPLIT_MIN = 900;
/** The widest the ticket and the two columns get. */
export const SHOW_DETAIL_SPLIT_MAX = 1120;

export function showDetailLayout(width: number): ShowDetailLayout {
  if (!Number.isFinite(width) || width < SHOW_DETAIL_COLUMN_MIN) return 'stacked';
  if (width < SHOW_DETAIL_SPLIT_MIN) return 'column';
  return 'split';
}

/** "$1,250.00", or null when nothing was paid in. */
export function dollars(amount: string | null): string | null {
  const total = amount === null ? Number.NaN : Number.parseFloat(amount);
  return Number.isFinite(total)
    ? `$${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : null;
}

/** Initials for a lineup avatar: "Wolf Parade" → "WP", "Lorde" → "LO". */
export function initialsFor(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** Gap between media tiles, in pt. */
export const MEDIA_GRID_GAP = 6;

/**
 * Media grid columns for a container width: as many ~104pt tiles as fit,
 * held to three on a phone and four on iPad (plan 3.2: "media three to
 * four up").
 */
export function mediaGridColumns(width: number): 3 | 4 {
  if (!Number.isFinite(width) || width <= 0) return 3;
  const fit = Math.floor((width + MEDIA_GRID_GAP) / (104 + MEDIA_GRID_GAP));
  return fit >= 4 ? 4 : 3;
}

/** Square tile edge for `columns` tiles across `width` with the grid gap. */
export function mediaTileSize(width: number, columns: number): number {
  if (!Number.isFinite(width) || width <= 0 || columns <= 0) return 0;
  return Math.floor((width - MEDIA_GRID_GAP * (columns - 1)) / columns);
}
