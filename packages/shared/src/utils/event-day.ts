/**
 * Ticketmaster searches by UTC time, and an evening show in the Americas is
 * already on the next UTC day. So ask for every hour that is this calendar
 * day somewhere, then keep the events dated that day at the venue.
 */
export function eventSearchWindow(date: string): { startDateTime: string; endDateTime: string } {
  const shift = (days: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  return { startDateTime: `${shift(-1)}T10:00:00Z`, endDateTime: `${shift(1)}T12:00:00Z` };
}

export function eventsOnDay<T extends { dates?: { start?: { localDate?: string } } }>(
  events: readonly T[],
  date: string,
): T[] {
  return events.filter((e) => e.dates?.start?.localDate === date);
}
