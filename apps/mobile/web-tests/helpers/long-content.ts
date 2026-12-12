<<<<<<< HEAD
import { PERFORMER_DETAIL, setlistOf, showRow, venueDetail } from './fixtures';
=======
import { ANNOUNCEMENT, IDS, PAST_SHOW, PERFORMER_DETAIL, setlistOf, showRow, venueDetail } from './fixtures';
>>>>>>> origin/datebook/mobile-foundation-fixes

// Long-content records, mocked over tRPC. They mirror the three records the
// web Task 1.5 audit seeds (apps/web/app/api/test/long-content/route.ts),
// so web and mobile stress the same data:
//   - a concert whose headliner is 103 characters and ends in a 63-character
//     token with no space or hyphen, so only overflow-wrap can break it
//     (mobile adds a 40-song setlist, which the web record has no need of);
//   - a 45-artist festival: the first artist is the headliner, the other 44
//     are support;
//   - a venue with no city (`city: ''`), which both shows are at.

/** No space or hyphen: the only wrap opportunity is a forced break. Same string as web. */
export const UNBROKEN_TOKEN = 'Hyperextendedunbrokenbandnamewithnospacesorhyphensanywhereatall';
export const LONG_HEADLINER = `The Extraordinarily Long Named Ensemble ${UNBROKEN_TOKEN}`;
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

/** Artist detail for the long-named headliner, with the long concert as its show. */
export function longArtistStubs() {
  return {
    ...longContentStubs(null),
    'performers.detail': {
      ...PERFORMER_DETAIL,
      id: LONG_IDS.headliner,
      name: LONG_HEADLINER,
      isFollowed: false,
      firstSeen: '2025-03-01',
      lastSeen: '2025-03-01',
    },
    'performers.userShows': [LONG_CONCERT],
    'performers.upcomingAnnouncements': [],
  };
}
<<<<<<< HEAD
=======

/**
 * Long lists for the list-scroll cases in size-classes.spec.ts: enough rows
 * that each list route's scroller overflows even the tallest audit window
 * (1024x1366). 40 past shows on /shows, 40 announcements per Discover feed,
 * and the audit show (`IDS.show`, so the route's path still works) with a
 * 40-song setlist.
 */
export function longListStubs() {
  const shows = Array.from({ length: 40 }, (_, i) =>
    showRow({
      id: `sb-long-list-${i + 1}`,
      date: `2025-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
      performers: [{ id: `sb-long-list-artist-${i + 1}`, name: `Long List Artist ${i + 1}`, imageUrl: null }],
    }),
  );
  const announcements = Array.from({ length: 40 }, (_, i) => ({
    ...ANNOUNCEMENT,
    id: `sb-long-announcement-${i + 1}`,
    headliner: i === 0 ? ANNOUNCEMENT.headliner : `Long Feed Artist ${i + 1}`,
  }));
  return {
    'shows.list': [PAST_SHOW, ...shows],
    'shows.detail': { ...PAST_SHOW, setlists: setlistOf(IDS.performer, 40, (i) => (i === 1 ? 'Sunset' : `Track ${i}`)) },
    'discover.followedFeed': { items: announcements, nextCursor: null },
    'discover.followedArtistsFeed': { items: announcements, nextCursor: null },
  };
}
>>>>>>> origin/datebook/mobile-foundation-fixes
