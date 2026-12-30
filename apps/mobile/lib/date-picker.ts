/**
 * Pure logic behind the calendar button on a date field (`DateField`):
 * which month the picker opens on, stepping by month or year, and what the
 * field shows for a stored value.
 */

import { formatDateMedium } from '@showbook/shared';
import { clampCursor, stepCursor, type CalendarBounds, type MonthCursor } from './calendarBounds';
import { isYmd, parseToIso } from './dateInput';

/** Old enough for anyone's first show. */
const FIRST_YEAR = 1950;
/** Tours and festivals go on sale at most a couple of years out. */
const YEARS_AHEAD = 5;

export function datePickerBounds(todayISO: string): CalendarBounds {
  const year = Number(todayISO.slice(0, 4));
  return {
    min: { year: FIRST_YEAR, month: 0 },
    max: { year: year + YEARS_AHEAD, month: 11 },
  };
}

/** The month of the field's date, or this month while it holds none. */
export function initialPickerCursor(value: string, todayISO: string): MonthCursor {
  const iso = parseToIso(value) ?? todayISO;
  return clampCursor(
    { year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) - 1 },
    datePickerBounds(todayISO),
  );
}

export function stepPickerMonth(cursor: MonthCursor, delta: number, todayISO: string): MonthCursor {
  return stepCursor(cursor, delta, datePickerBounds(todayISO));
}

export function stepPickerYear(cursor: MonthCursor, delta: number, todayISO: string): MonthCursor {
  return clampCursor({ ...cursor, year: cursor.year + delta }, datePickerBounds(todayISO));
}

/** A stored YYYY-MM-DD reads "Aug 5, 2018"; anything else is shown as typed. */
export function dateFieldText(value: string): string {
  return isYmd(value) && parseToIso(value) ? formatDateMedium(value.trim()) : value;
}
