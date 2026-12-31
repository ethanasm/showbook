/**
 * Shared validation bounds and helpers for show date, ticket count, and price.
 * Consumed by the tRPC `shows.create` / `shows.update` schemas and the web
 * Add/Edit form so client-side inline validation and server-side rejection
 * stay in lock-step.
 */

export const SHOW_DATE_MIN_YEAR = 1900;
export const SHOW_DATE_MAX_YEAR = 2100;
export const SHOW_DATE_MIN = `${SHOW_DATE_MIN_YEAR}-01-01`;
export const SHOW_DATE_MAX = `${SHOW_DATE_MAX_YEAR}-12-31`;

export const TICKET_COUNT_MIN = 1;
export const TICKET_COUNT_MAX = 999;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const INTEGER_RE = /^-?\d+$/;
const PRICE_PAID_RE = /^\d{1,8}(\.\d{1,2})?$/;

/** True when `value` is a real calendar date in `YYYY-MM-DD` form. */
export function isRealCalendarDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** True when `value` is a real calendar date within the supported year range. */
export function isShowDateInRange(value: string): boolean {
  if (!isRealCalendarDate(value)) return false;
  const year = Number(value.slice(0, 4));
  return year >= SHOW_DATE_MIN_YEAR && year <= SHOW_DATE_MAX_YEAR;
}

/**
 * Inline validator for a show date field. Empty strings return `null`
 * (required-ness is tracked separately so empty fields don't flash red
 * before the user fills them in).
 */
export function validateShowDate(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!isRealCalendarDate(trimmed)) {
    return 'Enter a valid date.';
  }
  const year = Number(trimmed.slice(0, 4));
  if (year < SHOW_DATE_MIN_YEAR || year > SHOW_DATE_MAX_YEAR) {
    return `Date must be between ${SHOW_DATE_MIN_YEAR} and ${SHOW_DATE_MAX_YEAR}.`;
  }
  return null;
}

/** Inline validator for an optional festival end date. */
export function validateShowEndDate(startDate: string, endDate: string): string | null {
  const trimmed = endDate.trim();
  if (!trimmed) return null;
  const dateErr = validateShowDate(trimmed);
  if (dateErr) return dateErr;
  if (startDate && isRealCalendarDate(startDate) && trimmed < startDate) {
    return 'End date must be on or after the start date.';
  }
  return null;
}

/** Inline validator for the optional Tickets input. Blank defaults to 1. */
export function validateTicketCount(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!INTEGER_RE.test(trimmed)) {
    return 'Tickets must be a whole number.';
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (parsed < TICKET_COUNT_MIN) {
    return `Tickets must be at least ${TICKET_COUNT_MIN}.`;
  }
  if (parsed > TICKET_COUNT_MAX) {
    return `Tickets must be ${TICKET_COUNT_MAX} or fewer.`;
  }
  return null;
}

/** Parses a validated ticket-count string, defaulting to 1 when blank or invalid. */
export function parseValidTicketCount(raw: string): number {
  if (validateTicketCount(raw) !== null) return 1;
  const trimmed = raw.trim();
  return trimmed ? Number.parseInt(trimmed, 10) : 1;
}

/**
 * A price as an import or a model wrote it, in the form the price field takes:
 * "$1,095.00" becomes "1095.00". Anything that isn't an amount becomes '', and
 * so does "85,00": dropping that comma would save a price 100 times too high.
 */
export function cleanImportedPrice(raw: string | null | undefined): string {
  const cleaned = raw?.replace(/[$\s]/g, '').replace(/,(?=\d{3}(?:\D|$))/g, '') ?? '';
  return PRICE_PAID_RE.test(cleaned) ? cleaned : '';
}

/** Inline validator for the optional Total cost input. */
export function validatePricePaid(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('-')) {
    return 'Total cost cannot be negative.';
  }
  if (!PRICE_PAID_RE.test(trimmed)) {
    return 'Total cost must be 0 or more, with up to two decimal places.';
  }
  return null;
}
