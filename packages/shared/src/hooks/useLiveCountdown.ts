import { useEffect, useState } from 'react';
import { showDaysAway, showDayWord } from '../utils/dates';

/**
 * A countdown label for a calendar-day show date (YYYY-MM-DD) that stays
 * right while the screen is open: "in 5 days", "tomorrow", then "today" or
 * "tonight" until the show's day is over. Shows have no stored start time,
 * so there is no hour countdown. It re-checks the clock once a minute.
 *
 * `fallback` is shown when `dateYmd` is null (e.g. multi-night runs
 * the user hasn't pinned a date for yet).
 */
export function useLiveCountdown(
  dateYmd: string | null,
  options?: { fallback?: string },
): string {
  const fallback = options?.fallback ?? 'date TBD';
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!dateYmd) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [dateYmd]);

  if (!dateYmd) return fallback;
  return formatCountdown(dateYmd, now);
}

/** Pure formatter, exposed for unit tests. */
export function formatCountdown(dateYmd: string, nowMs: number): string {
  const days = showDaysAway(dateYmd, nowMs);
  if (days === null) return 'date TBD';
  if (days > 1) return `in ${days} days`;
  if (days === 1) return 'tomorrow';
  // Today, or a later day of a festival that has already started.
  return showDayWord(nowMs).toLowerCase();
}
