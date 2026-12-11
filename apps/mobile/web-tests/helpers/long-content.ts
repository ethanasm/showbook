import { setlistOf, showRow, venueDetail } from './fixtures';

// Long-content records, mocked over tRPC. They mirror the three records the
// web Task 1.5 audit seeds (apps/web/app/api/test/long-content/route.ts on
// the web branch), so web and mobile stress the same data:
//   - a concert whose headliner is a 59-character name, with a 40-song
//     setlist;
//   - a 45-artist festival: the first artist is the headliner, the other 44
//     are support;
//   - a venue with no city (`city: ''`), which both shows are at.

export const LONG_HEADLINER = 'The Extraordinarily Long Named Ensemble And Their Orchestra';
export const FESTIVAL_NAME = 'Overflow Fest With A Deliberately Long Production Name';
export const NO_CITY_VENUE_NAME = 'The Venue With No City Recorded';

export const LONG_IDS = {
  concert: 'sb-long-concert',
  festival: 'sb-long-festival',
  venue: 'sb-long-venue',
  headliner: 'sb-long-headliner',
} as const;

export const NO_CITY_VENUE = {
  id: LONG_IDS.venue,
  name: NO_CITY_VENUE_NAME,
  city: '',
  stateRegion: null,
  country: 'US',
  latitude: null,
  longitude: null,
  googlePlaceId: null,
  photoUrl: null,
};

export const LONG_CONCERT = showRow({
  id: LONG_IDS.concert,
  date: '2025-03-01',
  venue: NO_CITY_VENUE,
  performers: [{ id: LONG_IDS.headliner, name: LONG_HEADLINER, imageUrl: null }],
  setlists: setlistOf(
    LONG_IDS.headliner,
    40,
    (i) => `Song Number ${String(i).padStart(2, '0')} From The Extended Live Set`,
  ),
});

export const LONG_FESTIVAL = showRow({
  id: LONG_IDS.festival,
  kind: 'festival',
  date: '2025-06-06',
  endDate: '2025-06-08',
  productionName: FESTIVAL_NAME,
  venue: NO_CITY_VENUE,
  performers: Array.from({ length: 45 }, (_, i) => ({
    id: `sb-long-fest-artist-${i + 1}`,
    name: `Overflow Fest Artist Number ${String(i + 1).padStart(2, '0')}`,
    imageUrl: null,
  })),
});

/** Stubs that put the three records in front of every screen that reads them. */
export function longContentStubs(detail: typeof LONG_CONCERT | typeof LONG_FESTIVAL | null) {
  return {
    'shows.list': [LONG_CONCERT, LONG_FESTIVAL],
    ...(detail ? { 'shows.detail': detail } : {}),
    'media.listForShow': [],
    'venues.detail': { ...venueDetail(NO_CITY_VENUE), slug: 'the-venue-with-no-city-recorded', userShowCount: 2 },
    'venues.userShows': [LONG_CONCERT, LONG_FESTIVAL],
  };
}
