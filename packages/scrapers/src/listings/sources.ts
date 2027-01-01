/**
 * The venues whose own websites are read every night for shows, exact
 * performances and when tickets open. Only sites whose robots.txt allows it
 * and that publish schema.org events belong here.
 */
export interface ListingSource {
  /** Stored on every row, so never change it. */
  id: string;
  /** The page that links to every production. */
  indexUrl: string;
  /** What a production's own address starts with. */
  productionPrefix: string;
  /** Where it plays. Dates and times are stored as that clock shows them. */
  timeZone: string;
  /** What its shows are. */
  kind: 'theatre' | 'concert' | 'comedy';
  /** The company or club as a venue in Showbook. The room is on each performance. */
  venue: { name: string; city: string; stateRegion: string; country: string; latitude: number; longitude: number };
}

export const LISTING_SOURCES: readonly ListingSource[] = [
  {
    id: 'berkeley-playhouse',
    indexUrl: 'https://berkeleyplayhouse.org/shows/',
    productionPrefix: 'https://berkeleyplayhouse.org/event/',
    timeZone: 'America/Los_Angeles',
    kind: 'theatre',
    // The Julia Morgan Theater, 2640 College Avenue (OpenStreetMap).
    venue: { name: 'Berkeley Playhouse', city: 'Berkeley', stateRegion: 'CA', country: 'US', latitude: 37.86227, longitude: -122.25399 },
  },
];

/**
 * Only the live site reads venues, so a test copy doesn't ask them too.
 * `VENUE_LISTINGS=off` stops it there.
 */
export const readsListings = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.NODE_ENV === 'production' && !env.APP_STAGE && env.VENUE_LISTINGS !== 'off';
