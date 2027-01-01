import type { performances, shows } from '@showbook/db';
import { addDays, instantInZone, isTimeZone } from '@showbook/shared';

export interface PassClock {
  /** When a ticket was known about, in time. See `ticketedAt` in the schema. */
  ticketedAt: Date | null;
  /** The show's last day, as it was when the pass was claimed. */
  lastDay: string | null;
  state: (typeof shows.$inferSelect)['state'];
  venueZone: string | null;
  performance: Pick<typeof performances.$inferSelect, 'localDate' | 'startsAt' | 'endsAt' | 'timeZone' | 'status'> | null;
}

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
  const zone = [performance?.timeZone, venueZone].find((z) => isTimeZone(z)) ?? 'Etc/GMT+12';
  if (ticketedAt && state !== 'watching') {
    const noon = instantInZone(addDays(lastDay, 1), '12:00', zone);
    return performance?.endsAt && performance.endsAt > noon ? performance.endsAt : noon;
  }
  return performance?.startsAt ?? instantInZone(addDays(lastDay, 1), '00:00', zone);
}
