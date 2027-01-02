import { addDays, instantInZone, isTimeZone, todayInTimeZone } from '@showbook/shared';

export interface QuietHours {
  /** HH:MM, by the clock in `timeZone`. The same time twice means none. */
  start: string;
  end: string;
  /** Null while it isn't known, which means none. */
  timeZone: string | null;
}

/** The quiet stretch an instant falls in, or null. */
export function quietSpan(at: Date, { start, end, timeZone }: QuietHours): { from: Date; until: Date } | null {
  const [starts, ends] = [start.slice(0, 5), end.slice(0, 5)];
  if (!isTimeZone(timeZone) || starts === ends) return null;
  const today = todayInTimeZone(timeZone, at);
  for (const day of [addDays(today, -1), today]) {
    const from = instantInZone(day, starts, timeZone);
    const until = instantInZone(starts < ends ? day : addDays(day, 1), ends, timeZone);
    if (from <= at && at < until) return { from, until };
  }
  return null;
}

/** A reminder that comes later than this before the sale is of little use. */
const LEAST_NOTICE_MS = 10 * 60_000;
const BEFORE_QUIET_MS = 5 * 60_000;

export interface Reminder {
  opensAt: Date;
  minutesBefore: number;
  /** When they asked, or when we learned the time if that was later. */
  askedAt: Date;
}

/**
 * When a sale's reminder goes out. In quiet hours it waits until they end, or,
 * when the sale opens before that, it goes out just before they begin. One that
 * was asked for later than that is sent at its own time, without a sound.
 */
export function reminderDueAt(
  { opensAt, minutesBefore, askedAt }: Reminder,
  quiet: QuietHours,
): Date {
  const due = new Date(opensAt.getTime() - minutesBefore * 60_000);
  const span = quietSpan(due, quiet);
  if (!span) return due;
  if (span.until.getTime() <= opensAt.getTime() - LEAST_NOTICE_MS) return span.until;
  const evening = new Date(span.from.getTime() - BEFORE_QUIET_MS);
  return askedAt < evening ? evening : due;
}

/**
 * Whether it goes out now. One whose time has passed, such as for a sale that
 * moved closer overnight, still waits for the morning if that is early enough.
 */
export function reminderIsDue(reminder: Reminder, quiet: QuietHours, now: Date): boolean {
  if (reminderDueAt(reminder, quiet) > now) return false;
  const span = quietSpan(now, quiet);
  return !span || span.until.getTime() > reminder.opensAt.getTime() - LEAST_NOTICE_MS;
}
