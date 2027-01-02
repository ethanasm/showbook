import { parseTime } from './timeInput';

/** HH:MM, which is what gets saved. */
export const isClock = (value: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/**
 * What to keep of a quiet hour while it is typed, so that Save can be pressed
 * in the middle: HH:MM once it is a time, and else the text with a space after
 * it. Without the space a typed "10:30", which could be either half of the
 * day, would look like a saved 10:30 AM.
 */
export function quietTime(typed: string, current: string): string {
  if (typed === current) return current;
  const text = typed.trimEnd();
  return parseTime(text) ?? (text && `${text} `);
}
