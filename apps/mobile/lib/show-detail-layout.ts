/**
 * Pure helpers for the Datebook show detail (Task 4.3): which layout the
 * screen takes for the width it is given, and the strings the ticket
 * header and Overview cells print. No React Native imports, so the unit
 * suite can run them in Node.
 *
 * The layout follows the width of the view the screen is mounted in, not
 * the window: inside the Shows split view on a 1366pt iPad the detail
 * pane is about 850pt wide and takes the `column` layout, while the same
 * show pushed full screen takes `split`.
 */

export type ShowDetailLayout = 'stacked' | 'column' | 'split';

/** Below this the screen stacks ticket, tabs and content full width. */
export const SHOW_DETAIL_COLUMN_MIN = 600;
/** At and above this the ticket moves to a left column beside the tabs. */
export const SHOW_DETAIL_SPLIT_MIN = 900;
/** Readable width of the `column` layout (plan 3.2: lists cap at 720). */
export const SHOW_DETAIL_COLUMN_MAX = 720;
/** Width of the ticket column in the `split` layout. */
export const SHOW_DETAIL_TICKET_COLUMN = 400;

export function showDetailLayout(width: number): ShowDetailLayout {
  if (!Number.isFinite(width) || width < SHOW_DETAIL_COLUMN_MIN) return 'stacked';
  if (width < SHOW_DETAIL_SPLIT_MIN) return 'column';
  return 'split';
}

/** Overview fact cells per row: two on a phone, four once there is room. */
export function overviewCellColumns(layout: ShowDetailLayout): 2 | 4 {
  return layout === 'column' ? 4 : 2;
}

/**
 * Whether the header is the full ticket or the collapsed yellow bar.
 * Overview always shows the ticket. Other tabs collapse it when it would
 * sit above the tabs (stacked, column); in `split` the ticket lives in
 * its own column and stays whole on every tab.
 */
export function headerIsExpanded(layout: ShowDetailLayout, tab: string): boolean {
  return layout === 'split' || tab === 'overview';
}

function parseYmd(date: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Whole calendar days from `now` to `date` (negative when past). */
export function calendarDaysFrom(date: string, now: Date = new Date()): number | null {
  const d = parseYmd(date);
  if (!d) return null;
  const ms = startOfDay(d).getTime() - startOfDay(now).getTime();
  return Math.round(ms / 86_400_000);
}

export interface TicketStub {
  /** Large figure ("59"), or null when the label stands alone. */
  value: string | null;
  label: string;
}

/**
 * The ticket stub under the perforation: a countdown before the show, a
 * "today" line on the night, and how long ago it was afterwards. A run
 * counts down to its first night and counts back from its last.
 */
export function ticketStub(
  date: string | null,
  endDate: string | null,
  isPast: boolean,
  now: Date = new Date(),
): TicketStub {
  if (!date) return { value: null, label: 'Date to be announced' };
  if (isPast) {
    const days = calendarDaysFrom(endDate ?? date, now);
    if (days === null) return { value: null, label: 'Attended' };
    const ago = Math.max(0, -days);
    if (ago === 0) return { value: null, label: 'Attended tonight' };
    if (ago === 1) return { value: null, label: 'Attended yesterday' };
    return { value: String(ago), label: 'days ago' };
  }
  const days = calendarDaysFrom(date, now);
  if (days === null) return { value: null, label: 'Upcoming' };
  if (days <= 0) {
    const toEnd = endDate ? calendarDaysFrom(endDate, now) : null;
    return { value: null, label: toEnd !== null && toEnd > 0 ? 'On now' : 'Tonight' };
  }
  if (days === 1) return { value: null, label: 'Tomorrow' };
  return { value: String(days), label: 'days to go' };
}

/** "Sun, Feb 7, 2027", or "Fri, Aug 9 – Sun, Aug 11, 2024" for a run. */
export function ticketDateLine(date: string | null, endDate: string | null): string {
  if (!date) return 'Date to be announced';
  const start = parseYmd(date);
  if (!start) return 'Date to be announced';
  const full = (d: Date) =>
    d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const end = endDate && endDate !== date ? parseYmd(endDate) : null;
  if (!end || end.getTime() <= start.getTime()) return full(start);
  const short = start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${short} – ${full(end)}`;
}

/** The State cell: "Have tickets", "Watching" or "Attended". */
export function stateLabel(isPast: boolean, state: string): string {
  if (isPast) return 'Attended';
  return state === 'ticketed' ? 'Have tickets' : 'Watching';
}

export interface PaidCell {
  value: string;
  sub?: string;
}

/** The Paid cell: total with cents, plus a per-ticket line for 2+ tickets. */
export function paidCell(pricePaid: string | null, ticketCount: number): PaidCell {
  const total = pricePaid === null ? Number.NaN : Number.parseFloat(pricePaid);
  if (!Number.isFinite(total)) return { value: '—' };
  const money = (n: number) => `$${n.toFixed(2)}`;
  if (ticketCount > 1) return { value: money(total), sub: `${money(total / ticketCount)} each` };
  return { value: money(total) };
}

/** The Seat cell's second line. */
export function ticketCountLabel(ticketCount: number): string {
  return ticketCount === 1 ? '1 ticket' : `${Math.max(0, ticketCount)} tickets`;
}

/**
 * A token colour at reduced opacity, for washes drawn on the ticket
 * (`accentText` at 12% behind the back and more buttons). Accepts
 * `#RGB` and `#RRGGBB`; anything else is returned unchanged.
 */
export function withAlpha(hex: string, alpha: number): string {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex);
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  const parts = short
    ? short.slice(1).map((c) => Number.parseInt(c + c, 16))
    : long
      ? long.slice(1).map((c) => Number.parseInt(c, 16))
      : null;
  if (!parts) return hex;
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${parts[0]},${parts[1]},${parts[2]},${a})`;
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
