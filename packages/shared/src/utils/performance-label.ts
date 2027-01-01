/**
 * The text of one performance, from its day and clock time at the venue. Never
 * converted to the reader's own time: a 7 PM curtain is at 7 PM there.
 */

/** "7 PM", "1:30 PM". Empty when the time isn't known. */
export function formatClockTime(time: string | null | undefined): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(time ?? '');
  if (!match) return '';
  const hour = Number(match[1]);
  const minutes = match[2] === '00' ? '' : `:${match[2]}`;
  return `${hour % 12 || 12}${minutes} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** "Sat, Feb 20", with the year when it isn't `thisYear`. */
export function formatPerformanceDay(day: string, thisYear: string): string {
  const year = day.slice(0, 4);
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
    ...(year === thisYear ? {} : { year: 'numeric' }),
  });
}

/** What a list of performances is grouped under: "February", with the year when it isn't `thisYear`. */
export function groupByMonth<T extends { localDate: string }>(
  performances: readonly T[],
  thisYear: string,
): { key: string; label: string; performances: (T & { day: string })[] }[] {
  const months = new Map<string, { key: string; label: string; performances: (T & { day: string })[] }>();
  for (const performance of performances) {
    const date = new Date(`${performance.localDate}T12:00:00Z`);
    const key = performance.localDate.slice(0, 7);
    const month = months.get(key) ?? {
      key,
      label: date.toLocaleDateString('en-US', {
        month: 'long',
        timeZone: 'UTC',
        ...(key.startsWith(thisYear) ? {} : { year: 'numeric' }),
      }),
      performances: [],
    };
    // "Sat 20": the month is right above it.
    const weekday = date.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    month.performances.push({ ...performance, day: `${weekday} ${date.getUTCDate()}` });
    months.set(key, month);
  }
  return [...months.values()];
}

/** "17 performances", "1 performance". */
export const performanceCount = (count: number): string => `${count} performance${count === 1 ? '' : 's'}`;
