import { resolveRequestToday } from '@showbook/shared';

/**
 * Lifecycle state for a show being created or edited.
 *
 * A date before today is always `past`. Today or later is `ticketed`
 * when the user said they have tickets (`hasTickets`) or entered a
 * seat or price (both imply tickets), otherwise `watching`.
 *
 * "Today" is a calendar day, compared as a YYYY-MM-DD string: the
 * client's local day when it sent one (`clientToday`, accepted within a
 * day of UTC), else the server's local day. Comparing `Date` objects
 * here used to read the show date as UTC midnight against local
 * midnight, which filed tonight's show as past on servers west of UTC.
 */
export type DerivedShowState = 'past' | 'ticketed' | 'watching';

export function deriveShowState(
  input: {
    date: string;
    seat?: string | null;
    pricePaid?: string | null;
    hasTickets?: boolean;
    clientToday?: string | null;
  },
  now: Date = new Date(),
): DerivedShowState {
  const today = resolveRequestToday(input.clientToday, now);
  if (input.date.slice(0, 10) < today) return 'past';
  if (input.hasTickets || input.seat || input.pricePaid) return 'ticketed';
  return 'watching';
}
