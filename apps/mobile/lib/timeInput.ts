/**
 * The Add form's "Local time" field: takes "7:30 PM", "7pm" or "19:30" and
 * keeps HH:MM. A bare "7:30" is refused rather than guessed at.
 */

export const TIME_ERROR = 'Try 7:30 PM';

/** HH:MM, or null when it isn't a time. */
export function parseTime(text: string): string | null {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?(?:m\.?)?$/i.exec(text.trim());
  if (!match) return null;
  const [, rawHour, rawMinute, half] = match;
  let hour = Number(rawHour);
  const minute = Number(rawMinute ?? 0);
  if (minute > 59) return null;
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0);
  } else if (rawMinute === undefined || hour > 23 || (hour > 0 && hour < 13 && !rawHour!.startsWith('0'))) {
    // "7", "7:30" and "10:30" could be morning or evening.
    return null;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}
