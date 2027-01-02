/** Where somebody can look for a resold ticket. Only the public title goes into a link. */
export interface ResaleSearch {
  name: string;
  url: string;
}

const MARKETS: [string, string][] = [
  ['StubHub', 'https://www.stubhub.com/search?q='],
  ['TickPick', 'https://www.tickpick.com/search/?q='],
  ['SeatGeek', 'https://seatgeek.com/search?search='],
  ['Vivid Seats', 'https://www.vividseats.com/search?searchTerm='],
];

export function resaleSearches(title: string): ResaleSearch[] {
  const query = encodeURIComponent(title.trim().slice(0, 120));
  return query ? MARKETS.map(([name, start]) => ({ name, url: start + query })) : [];
}
