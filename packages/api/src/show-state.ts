/**
 * Lifecycle state for a show being created or edited.
 *
 * A date before today is always `past`. Today or later is `ticketed`
 * when the user said they have tickets (`hasTickets`) or entered a
 * seat or price (both imply tickets), otherwise `watching`.
 */
export type DerivedShowState = 'past' | 'ticketed' | 'watching';

export function deriveShowState(
  input: {
    date: string;
    seat?: string | null;
    pricePaid?: string | null;
    hasTickets?: boolean;
  },
  now: Date = new Date(),
): DerivedShowState {
  const showDate = new Date(input.date);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  if (showDate < today) return 'past';
  if (input.hasTickets || input.seat || input.pricePaid) return 'ticketed';
  return 'watching';
}
