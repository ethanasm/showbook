import type { performances, shows } from '@showbook/db';
import { addDays, formatClockTime, formatPerformanceDay, instantInZone, isTimeZone } from '@showbook/shared';

export interface PassClock {
  /** When a ticket was known about, in time. See `ticketedAt` in the schema. */
  ticketedAt: Date | null;
  /** The show's last day, as it was when the pass was claimed. */
  lastDay: string | null;
  state: (typeof shows.$inferSelect)['state'];
  venueZone: string | null;
  performance: Pick<typeof performances.$inferSelect, 'localDate' | 'startsAt' | 'endsAt' | 'timeZone' | 'status'> | null;
}

export const zoneOf = ({ performance, venueZone }: Pick<PassClock, 'performance' | 'venueZone'>) =>
  [performance?.timeZone, venueZone].find((z) => isTimeZone(z));

/**
 * When a pass stops, by the venue's clock.
 *
 * Without a ticket: at the published start, or at the end of that day when the
 * time isn't known. With one: noon the day after, or the known end if later.
 * Null while there is no date to count from, after a postponement for one.
 *
 * This is not when the show itself becomes past (`showOverAt`): the two are
 * worked out separately on purpose.
 */
export function passEndsAt({ ticketedAt, lastDay: claimedDay, state, venueZone, performance }: PassClock): Date | null {
  if (!claimedDay || performance?.status === 'postponed') return null;
  const lastDay = performance && performance.localDate > claimedDay ? performance.localDate : claimedDay;
  // Without a zone the day is over when it is over everywhere.
  const zone = zoneOf({ performance, venueZone }) ?? 'Etc/GMT+12';
  if (ticketedAt && state !== 'watching') {
    const noon = instantInZone(addDays(lastDay, 1), '12:00', zone);
    return performance?.endsAt && performance.endsAt > noon ? performance.endsAt : noon;
  }
  return performance?.startsAt ?? instantInZone(addDays(lastDay, 1), '00:00', zone);
}

/** What people call the venue's clock: "PT", or "Pacific Time". Null for a zone that isn't known. */
export function zoneName(zone: string | undefined, at: Date, style: 'shortGeneric' | 'longGeneric'): string | null {
  if (!zone) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: style }).formatToParts(at);
  return parts.find(({ type }) => type === 'timeZoneName')?.value ?? null;
}

/** That moment in words, by the venue's clock: "Sat, Feb 20, 2027 · 7 PM PT". */
export function passEndLabel(clock: PassClock): string | null {
  const endsAt = passEndsAt(clock);
  if (!endsAt) return null;
  const known = zoneOf(clock);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: known ?? 'Etc/GMT+12',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(endsAt)
      .map(({ type, value }) => [type, value]),
  );
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${parts.hour}:${parts.minute}`;
  const midnight = time === '00:00';
  const words = midnight ? 'end of day' : time === '12:00' ? 'noon' : formatClockTime(time);
  const zone = zoneName(known, endsAt, 'shortGeneric');
  return `${formatPerformanceDay(midnight ? addDays(day, -1) : day, '')} · ${[words, zone].filter(Boolean).join(' ')}`;
}
