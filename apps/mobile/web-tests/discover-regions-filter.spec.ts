import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Discover → Region menu. Regions come from `preferences.get`; picking one
// keeps every show in it, at venues the user follows and ones they don't,
// and other venues are one search away. Screenshots land in
// `web-tests/.screenshots/` (gitignored).

const TEST_SESSION = {
  token: 'discover-filter-token',
  user: {
    id: 'discover-filter-user',
    email: 'discover-filter@showbook.dev',
    name: 'Discover Filter',
    image: null,
  },
};

const NOW = new Date();
const FUTURE = (days: number): string => {
  const d = new Date(NOW);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

const REGIONS = [
  { id: 'region-nyc', cityName: 'New York', radiusMiles: 30, active: true, latitude: 40.7, longitude: -74.0 },
  { id: 'region-bay', cityName: 'San Francisco', radiusMiles: 25, active: true, latitude: 37.77, longitude: -122.42 },
];

const NEARBY_ITEMS = [
  {
    id: 'a-1',
    showDate: FUTURE(7),
    kind: 'concert',
    headliner: 'Phoebe Bridgers',
    productionName: null,
    support: [],
    headlinerPerformerId: 'p-1',
    supportPerformerIds: [],
    venue: { id: 'venue-bowery', name: 'Bowery Ballroom', city: 'New York' },
    venueId: 'venue-bowery',
    regionId: 'region-nyc',
    regionCityName: 'New York',
    regionRadiusMiles: 30,
    onSaleDate: FUTURE(3),
    onSaleStatus: 'announced',
    sourceUrl: null,
  },
  {
    id: 'a-2',
    showDate: FUTURE(12),
    kind: 'concert',
    headliner: 'Black Country, New Road',
    productionName: null,
    support: [],
    headlinerPerformerId: 'p-2',
    supportPerformerIds: [],
    venue: { id: 'venue-bowery', name: 'Bowery Ballroom', city: 'New York' },
    venueId: 'venue-bowery',
    regionId: 'region-nyc',
    regionCityName: 'New York',
    regionRadiusMiles: 30,
    onSaleDate: FUTURE(5),
    onSaleStatus: 'on_sale',
    sourceUrl: null,
  },
  {
    id: 'a-3',
    showDate: FUTURE(20),
    kind: 'comedy',
    headliner: 'John Mulaney',
    productionName: null,
    support: [],
    headlinerPerformerId: 'p-3',
    supportPerformerIds: [],
    venue: { id: 'venue-msg', name: 'Madison Square Garden', city: 'New York' },
    venueId: 'venue-msg',
    regionId: 'region-nyc',
    regionCityName: 'New York',
    regionRadiusMiles: 30,
    onSaleDate: FUTURE(1),
    onSaleStatus: 'on_sale',
    sourceUrl: null,
  },
  {
    id: 'a-4',
    showDate: FUTURE(9),
    kind: 'concert',
    headliner: 'Jay Som',
    productionName: null,
    support: [],
    headlinerPerformerId: 'p-4',
    supportPerformerIds: [],
    venue: { id: 'venue-fillmore', name: 'The Fillmore', city: 'San Francisco' },
    venueId: 'venue-fillmore',
    regionId: 'region-bay',
    regionCityName: 'San Francisco',
    regionRadiusMiles: 25,
    onSaleDate: FUTURE(2),
    onSaleStatus: 'on_sale',
    sourceUrl: null,
  },
];

const OUT_DIR = join(__dirname, '.screenshots');

test.beforeAll(() => {
  mkdirSync(OUT_DIR, { recursive: true });
});

test.describe('mobile web — discover region filter', () => {
  test('one region keeps every show in it, and search finds a venue there', async ({
    page,
  }) => {
    await page.addInitScript(
      ({ token, userJson }) => {
        window.localStorage.setItem('secureStore::showbook.auth.token', token);
        window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
        window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
      },
      { token: TEST_SESSION.token, userJson: JSON.stringify(TEST_SESSION.user) },
    );

    await page.route('**/api/trpc/**', async (route) => {
      const url = new URL(route.request().url());
      const procedurePath = url.pathname.split('/api/trpc/')[1] ?? '';
      const baseProcedure = procedurePath.split('?')[0] ?? '';
      const isBatch = url.searchParams.get('batch') === '1';
      const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];

      const dataFor = (proc: string): unknown => {
        if (proc === 'discover.nearbyFeed') {
          return { items: NEARBY_ITEMS, hasRegions: true, nextCursors: {} };
        }
        if (proc === 'discover.followedFeed' || proc === 'discover.followedArtistsFeed') {
          return { items: [], nextCursor: null };
        }
        if (proc === 'preferences.get') {
          return {
            regions: REGIONS,
            notifications: { email: false, push: false },
            emailDigest: { enabled: false },
          };
        }
        if (proc === 'venues.followed' || proc === 'performers.followed') {
          return [];
        }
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

    await page.goto('/discover');
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Jay Som').first()).toBeVisible();

    await page.getByTestId('discover-filter-regions').click();
    await expect(page.getByLabel('Any region I follow, 4 shows')).toBeVisible();
    await expect(page.getByLabel('San Francisco, 1 show')).toBeVisible();
    await page.getByLabel('New York, 3 shows').click();
    await expect(page.getByTestId('discover-menu-done')).toHaveText('Show 3 shows');
    await page.waitForTimeout(300);
    await page.screenshot({
      path: join(OUT_DIR, '12-discover-region-menu.png'),
      animations: 'disabled',
    });
    await page.getByTestId('discover-menu-done').click();

    await expect(page.getByTestId('discover-filter-regions')).toHaveText('New York');
    // Picking widens the last chip; the row scrolls so its clear button shows.
    await expect(page.getByTestId('discover-filter-regions-clear')).toBeInViewport({ ratio: 0.99 });
    await expect(page.getByText('John Mulaney').first()).toBeVisible();
    await expect(page.getByText('Jay Som')).toHaveCount(0);

    // None of these venues is followed; the search still narrows to one.
    await page.getByTestId('discover-search-input').fill('Bowery');
    await expect(page.getByText('Phoebe Bridgers').first()).toBeVisible();
    await expect(page.getByText('Black Country, New Road').first()).toBeVisible();
    await expect(page.getByText('John Mulaney')).toHaveCount(0);
    await page.screenshot({
      path: join(OUT_DIR, '13-discover-region-picked.png'),
      animations: 'disabled',
    });

    // Nothing there: say so, and offer the way back.
    await page.getByTestId('discover-search-input').fill('zzz');
    await expect(page.getByText('Nothing near New York matches “zzz”.')).toBeVisible();
    await page.getByTestId('discover-clear-filters').click();
    await expect(page.getByTestId('discover-filter-regions')).toHaveText('Region');
  });
});
