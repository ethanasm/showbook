/**
 * Pure layout helpers for `components/ShowActionSheet`: which rows it shows
 * and how tall its body is, so the Sheet can fit the rows exactly (no
 * clipped "Delete show" on a short phone, no blank band on an iPad form
 * sheet).
 */

export type ShowActionState = 'past' | 'ticketed' | 'watching';

/** Each action row is 48pt (12 + 23pt body line + 12 + hairline, min 48) at the default text size. */
export const SHOW_ACTION_ROW_HEIGHT = 48;
/** The body's top padding above the first row. */
export const SHOW_ACTION_BODY_PADDING_TOP = 8;
/**
 * The optional header (date tile, title, venue and date, Close): a 48pt
 * row plus 12pt under it, at the default text size.
 */
export const SHOW_ACTION_HEADER_HEIGHT = 60;

/** "Get tickets" appears on a watching or ticketed show that has a ticket URL. */
export function showsTicketsAction(
  ticketUrl: string | null | undefined,
  state: ShowActionState,
): boolean {
  return Boolean(ticketUrl) && (state === 'watching' || state === 'ticketed');
}

/**
 * Rows in the sheet: Edit show, Edit setlist and Delete always; Get tickets
 * (see above); I have tickets (watching) or Mark as watched (ticketed); and
 * the sold-out / cancelled pair when the caller passes a ticket status.
 */
export function showActionRowCount(input: {
  state: ShowActionState;
  ticketUrl?: string | null;
  hasTicketStatus: boolean;
}): number {
  let rows = 3;
  if (showsTicketsAction(input.ticketUrl, input.state)) rows += 1;
  if (input.state === 'watching' || input.state === 'ticketed') rows += 1;
  if (input.hasTicketStatus) rows += 2;
  return rows;
}

/** Estimated body height at the default text size; the sheet re-fits to the measured height. */
export function showActionBodyHeight(
  rowCount: number,
  opts: { header?: boolean } = {},
): number {
  return (
    SHOW_ACTION_BODY_PADDING_TOP +
    (opts.header ? SHOW_ACTION_HEADER_HEIGHT : 0) +
    Math.max(0, rowCount) * SHOW_ACTION_ROW_HEIGHT
  );
}
