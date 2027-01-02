import { lastShowDay, resolveRequestToday } from '@showbook/shared';

/**
 * Lifecycle state for a show being created or edited.
 *
 * A last day before today is always `past`; a festival is still on until
 * its end date, so one added or edited on day two is not. Today or later is `ticketed`
 * when the user said they have tickets (`hasTickets`) or entered a
 * seat or price (both imply tickets), otherwise `watching`.
 *
 * A postponed show waits for its new date (`awaitsDate`), so its old one never
 * makes it `past`.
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
    endDate?: string | null;
    seat?: string | null;
    pricePaid?: string | null;
    hasTickets?: boolean;
    clientToday?: string | null;
    awaitsDate?: boolean;
  },
  now: Date = new Date(),
): DerivedShowState {
  const today = resolveRequestToday(input.clientToday, now);
  const lastDay = lastShowDay(input.date.slice(0, 10), input.endDate?.slice(0, 10));
  if (lastDay < today && !input.awaitsDate) return 'past';
  if (input.hasTickets || input.seat || input.pricePaid) return 'ticketed';
  return 'watching';
}
