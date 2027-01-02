/**
 * The venues whose own websites are read every night for shows, exact
 * performances and when tickets open. Only sites whose robots.txt allows it
 * belong here.
 */
export interface ListingSource {
  /** Stored on every row, so never change it. */
  id: string;
  /**
   * How the site is written. Left out: a page for each production with
   * schema.org events. `runs`: one that says only when a production runs.
   * `ticketweb`: one page with every night.
   */
  site?: 'runs' | 'ticketweb';
  /** Read and shown only where `VENUE_PILOT` names it. */
  pilot?: true;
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
  {
    id: 'sf-playhouse',
    site: 'runs',
    pilot: true,
    indexUrl: 'https://sfplayhouse.org/',
    productionPrefix: 'https://sfplayhouse.org/',
    timeZone: 'America/Los_Angeles',
    kind: 'theatre',
    // 450 Post Street (OpenStreetMap).
    venue: { name: 'San Francisco Playhouse', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.78838, longitude: -122.40954 },
  },
  {
    id: 'the-independent',
    site: 'ticketweb',
    pilot: true,
    indexUrl: 'https://www.theindependentsf.com/',
    productionPrefix: 'https://www.theindependentsf.com/tm-event/',
    timeZone: 'America/Los_Angeles',
    kind: 'concert',
    // 628 Divisadero Street (OpenStreetMap).
    venue: { name: 'The Independent', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.77552, longitude: -122.43777 },
  },
];

/** Whether this source is read here: always, or for a pilot only when `VENUE_PILOT` names it. */
export const isSourceOn = (source: Pick<ListingSource, 'id' | 'pilot'>, env: NodeJS.ProcessEnv = process.env): boolean =>
  !source.pilot || (env.VENUE_PILOT ?? '').split(',').some((id) => id.trim() === source.id);

/**
 * Only the live site reads venues, so a test copy doesn't ask them too.
 * `VENUE_LISTINGS=off` stops it there.
 */
export const readsListings = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.NODE_ENV === 'production' && !env.APP_STAGE && env.VENUE_LISTINGS !== 'off';
