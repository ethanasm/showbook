/**
 * Date helpers for web-harness fixtures.
 *
 * The app splits shows and announcements into past / upcoming against the
 * real clock, so a fixture that hard-codes a calendar date flips sides once
 * that date goes by. Build fixture dates relative to today instead so each
 * row stays upcoming or past as the spec intends, whenever it runs.
 */

/** YYYY-MM-DD for the local calendar day `days` from today (negative = past). */
export function daysFromToday(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Midnight-UTC ISO timestamp on the calendar day `days` from today. */
export function isoDaysFromToday(days: number): string {
  return `${daysFromToday(days)}T00:00:00.000Z`;
}
