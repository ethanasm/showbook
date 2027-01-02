import { test, expect } from '@playwright/test';

// Regression coverage for "the just-followed entity becomes the filter":
// following a venue / artist or adding a region from a filter menu must
// leave the feed scoped to it immediately (its ingest-pending state visible
// up front). Each feed starts with one announcement for a *base* entity;
// once the new one is the filter that row goes, the menu's chip reads its
// name, and the scoped-empty copy renders.
//
// Mutations are mocked statefully — the followed-list / preferences mocks
// include the new entity once the follow / add mutation lands, mirroring
// what the real backend's invalidation round-trip returns.

const TEST_SESSION = {
  token: 'add-select-token',
  user: {
    id: 'add-select-user',
    email: 'add-select@showbook.dev',
    name: 'Add Select',
    image: null,
  },
};

const FUTURE = '2030-06-01';

const BASE_VENUE = { id: 'venue-base', name: 'Bowery Ballroom', city: 'New York', stateRegion: 'NY' };
const NEW_VENUE = {
  id: 'venue-new',
  name: 'Mercury Lounge',
  city: 'New York',
  stateRegion: 'NY',
  country: 'US',
  googlePlaceId: null,
};
const BASE_ARTIST = { id: 'artist-base', name: 'Arctic Monkeys', imageUrl: null };
const NEW_ARTIST = { id: 'artist-new', name: 'Radiohead', imageUrl: null };
const BASE_REGION = { id: 'region-base', cityName: 'New York', radiusMiles: 30, active: true, latitude: 40.71, longitude: -74.0 };
const NEW_REGION = { id: 'region-new', cityName: 'Hoboken', radiusMiles: 25, active: true, latitude: 40.744, longitude: -74.032 };

const VENUE_FEED_ITEM = {
  id: 'fa-1',
  showDate: FUTURE,
  kind: 'concert',
  headliner: 'Base Venue Headliner',
  productionName: null,
  support: [],
  headlinerPerformerId: 'p-other',
  supportPerformerIds: [],
  venue: { id: BASE_VENUE.id, name: BASE_VENUE.name, city: BASE_VENUE.city },
  venueId: BASE_VENUE.id,
  onSaleDate: '2029-06-01',
  onSaleStatus: 'on_sale',
  sourceUrl: null,
};

const ARTIST_FEED_ITEM = {
  ...VENUE_FEED_ITEM,
  id: 'fa-2',
  headliner: BASE_ARTIST.name,
  headlinerPerformerId: BASE_ARTIST.id,
};

const NEARBY_FEED_ITEM = {
  ...VENUE_FEED_ITEM,
  id: 'fa-3',
  headliner: 'Base Region Headliner',
  regionId: BASE_REGION.id,
  regionCityName: BASE_REGION.cityName,
  regionRadiusMiles: BASE_REGION.radiusMiles,
};

async function seedSession(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(
    ({ token, userJson }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    },
    { token: TEST_SESSION.token, userJson: JSON.stringify(TEST_SESSION.user) },
  );
}

async function installMocks(page: import('@playwright/test').Page): Promise<void> {
  // Flipped by the respective mutation mocks so the post-add refetches
  // include the new entity, like the real backend would.
  const state = { venueFollowed: false, artistFollowed: false, regionAdded: false };

  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const baseProcedure = (url.pathname.split('/api/trpc/')[1] ?? '').split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];

    const dataFor = (proc: string): unknown => {
      if (proc === 'discover.followedFeed') {
        return { items: [VENUE_FEED_ITEM], nextCursor: null };
      }
      if (proc === 'discover.followedArtistsFeed') {
        return { items: [ARTIST_FEED_ITEM], nextCursor: null };
      }
      if (proc === 'discover.nearbyFeed') {
        return { items: [NEARBY_FEED_ITEM], hasRegions: true, nextCursors: {} };
      }
      if (proc === 'discover.ingestStatus') {
        return { venueIds: [], performerIds: [], regionIds: [] };
      }
      if (proc === 'venues.followed') {
        return state.venueFollowed ? [BASE_VENUE, NEW_VENUE] : [BASE_VENUE];
      }
      if (proc === 'performers.followed') {
        return state.artistFollowed ? [BASE_ARTIST, NEW_ARTIST] : [BASE_ARTIST];
      }
      if (proc === 'preferences.get') {
        return {
          regions: state.regionAdded ? [BASE_REGION, NEW_REGION] : [BASE_REGION],
          notifications: { email: false, push: false },
          emailDigest: { enabled: false },
        };
      }
      if (proc === 'venues.search') return [NEW_VENUE];
      if (proc === 'enrichment.searchPlaces') {
        return [
          {
            placeId: 'place-hoboken',
            displayName: 'Hoboken',
            formattedAddress: 'Hoboken, NJ, USA',
          },
        ];
      }
      if (proc === 'enrichment.placeDetails') {
        return { name: 'Hoboken', city: 'Hoboken', latitude: 40.744, longitude: -74.032 };
      }
      if (proc === 'discover.searchArtists') {
        return [{ id: 'tm-radiohead', name: 'Radiohead', imageUrl: null, mbid: null }];
      }
      if (proc === 'venues.follow') {
        state.venueFollowed = true;
        return { success: true };
      }
      if (proc === 'performers.followAttraction') {
        state.artistFollowed = true;
        return { performerId: NEW_ARTIST.id };
      }
      if (proc === 'preferences.addRegion') {
        state.regionAdded = true;
        return { ...NEW_REGION, ingestJobId: 'job-1' };
      }
      if (proc === 'discover.watchedAnnouncementIds') return [];
      if (proc === 'discover.savedShows') return [];
      if (proc === 'shows.list') return [];
      return null;
    };

    const results = procedures.map((p) => ({ result: { data: { json: dataFor(p) } } }));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
}

async function follow(
  page: import('@playwright/test').Page,
  kind: 'venues' | 'artists' | 'regions',
): Promise<void> {
  await page.getByTestId('discover-filters').click();
  await page.getByTestId(`discover-filter-${kind}`).click();
  await page.getByTestId(`discover-follow-${kind}`).click();
  // The follow search opens once the menu has gone.
  await expect(page.getByTestId(`discover-menu-${kind}`)).toHaveCount(0);
}

test.describe('mobile web — discover add filters to the new follow', () => {
  test.beforeEach(async ({ page }) => {
    await seedSession(page);
    await installMocks(page);
  });

  test('following a venue scopes the feed to it', async ({ page }) => {
    await page.goto('/discover');
    await page.waitForLoadState('networkidle');

    // Unfiltered feed shows the base venue's announcement.
    await expect(page.getByText('Base Venue Headliner').first()).toBeVisible();

    await follow(page, 'venues');

    await page.getByTestId('discover-add-venue-input').fill('Mercury');
    const result = page.getByTestId('discover-add-venue-result-venue-new');
    await expect(result).toBeVisible({ timeout: 5_000 });
    await result.click();

    await expect(page.getByTestId('discover-filters')).toHaveText('Filters1', { timeout: 5_000 });
    await expect(page.getByText(/^No upcoming shows at Mercury Lounge/)).toBeVisible();
    await expect(page.getByText('Base Venue Headliner')).toHaveCount(0);
  });

  test('following an artist scopes the feed to it', async ({ page }) => {
    await page.goto('/discover');
    await page.waitForLoadState('networkidle');

    await expect(page.getByTestId('discover-row-fa-2')).toBeVisible();

    await follow(page, 'artists');

    await page.getByTestId('discover-add-artist-input').fill('Radio');
    const result = page.getByTestId('discover-add-artist-result-tm-radiohead');
    await expect(result).toBeVisible({ timeout: 5_000 });
    await result.click();

    await expect(page.getByTestId('discover-filters')).toHaveText('Filters1', { timeout: 5_000 });
    await expect(page.getByText(/^No upcoming shows with Radiohead/)).toBeVisible();
    await expect(page.getByTestId('discover-row-fa-2')).toHaveCount(0);
  });

  test('adding a region scopes the feed to it', async ({ page }) => {
    await page.goto('/discover');
    await page.waitForLoadState('networkidle');

    await expect(page.getByText('Base Region Headliner').first()).toBeVisible();

    await follow(page, 'regions');

    await page.getByTestId('regions-add-city-input').fill('Hobo');
    const suggestion = page.getByTestId('regions-add-suggestion-place-hoboken');
    await expect(suggestion).toBeVisible({ timeout: 5_000 });
    await suggestion.click();

    const submit = page.getByTestId('regions-add-submit');
    await expect(submit).toBeEnabled({ timeout: 5_000 });
    await submit.click();

    await expect(page.getByTestId('discover-filters')).toHaveText('Filters1', { timeout: 5_000 });
    await expect(page.getByText(/^No upcoming shows near Hoboken/)).toBeVisible();
    await expect(page.getByText('Base Region Headliner')).toHaveCount(0);
  });
});
