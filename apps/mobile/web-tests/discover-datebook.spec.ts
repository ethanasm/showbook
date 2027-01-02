import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { daysFromToday } from './fixture-dates';

// Datebook Discover (Task 4.4). Every control on the screen is reachable at
// the three mobile width classes (390x844 phone, 820x1180 medium, 1366x1024
// tablet), rows carry Watch as their only inline button plus a More button
// that opens the same sheet as long-press, and the layout follows the class:
// a 720pt list column on medium, the list with a Following panel beside it on
// tablet.
//
// Set DISCOVER_SHOTS_DIR (and DISCOVER_SHOTS_LABEL, e.g. "before"/"after") to
// also write screenshots of each class in light and dark.

const TEST_SESSION = {
  token: 'discover-datebook-token',
  user: {
    id: 'discover-datebook-user',
    email: 'discover-datebook@showbook.dev',
    name: 'Discover Datebook',
    image: null,
  },
};

const LONG_HEADLINER = 'The Extraordinarily Long Named Ensemble And Their Orchestra';

function item(over: Record<string, unknown>): Record<string, unknown> {
  return {
    runStartDate: null,
    runEndDate: null,
    performanceDates: null,
    productionName: null,
    support: [],
    headlinerPerformerId: null,
    supportPerformerIds: [],
    onSaleDate: daysFromToday(-10),
    onSaleStatus: 'on_sale',
    sourceUrl: null,
    ticketUrl: null,
    headlinerImageUrl: null,
    ...over,
  };
}

const VENUES = {
  echo: { id: 'venue-echo', name: 'The Echo', city: 'Los Angeles' },
  echoplex: { id: 'venue-echoplex', name: 'Echoplex', city: 'Los Angeles' },
  encore: { id: 'venue-encore', name: 'Encore Theater', city: 'Las Vegas' },
  graton: { id: 'venue-graton', name: 'The Event At Graton', city: 'Rohnert Park' },
  nocity: { id: 'venue-nocity', name: 'Warehouse Nine', city: '' },
  westgate: { id: 'venue-westgate', name: 'Westgate Las Vegas', city: 'Las Vegas' },
};

const FOLLOWED_ITEMS = [
  item({
    id: 'd-june',
    showDate: daysFromToday(0),
    kind: 'concert',
    headliner: 'June McDoom',
    support: ['Eliana Glass'],
    headlinerPerformerId: 'p-june',
    venue: VENUES.echo,
    venueId: VENUES.echo.id,
    ticketUrl: 'https://www.ticketmaster.com/event/june',
  }),
  item({
    id: 'd-frights',
    showDate: daysFromToday(0),
    kind: 'concert',
    headliner: 'The Frights',
    venue: VENUES.echoplex,
    venueId: VENUES.echoplex.id,
  }),
  item({
    id: 'd-nate',
    showDate: daysFromToday(1),
    runStartDate: daysFromToday(1),
    runEndDate: daysFromToday(4),
    performanceDates: [1, 2, 3, 4].map(daysFromToday),
    kind: 'comedy',
    headliner: 'Nate Bargatze',
    venue: VENUES.encore,
    venueId: VENUES.encore.id,
  }),
  item({
    id: 'd-melissa',
    showDate: daysFromToday(2),
    kind: 'theatre',
    headliner: 'Melissa Joan Hart',
    venue: VENUES.graton,
    venueId: VENUES.graton.id,
    onSaleStatus: 'presale',
    onSaleDate: daysFromToday(3),
  }),
  item({
    id: 'd-long',
    showDate: daysFromToday(4),
    kind: 'concert',
    headliner: LONG_HEADLINER,
    venue: VENUES.nocity,
    venueId: VENUES.nocity.id,
    onSaleStatus: 'sold_out',
  }),
  item({
    id: 'd-barry',
    showDate: daysFromToday(5),
    runStartDate: daysFromToday(5),
    runEndDate: daysFromToday(12),
    performanceDates: [5, 6, 7, 9, 10, 11, 12].map(daysFromToday),
    kind: 'concert',
    headliner: 'Barry Manilow',
    venue: VENUES.westgate,
    venueId: VENUES.westgate.id,
  }),
  item({
    id: 'd-cancelled',
    showDate: daysFromToday(6),
    kind: 'festival',
    headliner: 'Desert Daze',
    venue: VENUES.echoplex,
    venueId: VENUES.echoplex.id,
    onSaleStatus: 'cancelled',
  }),
];

const FOLLOWED_VENUES = Object.values(VENUES).map((v) => ({ ...v }));

type Viewport = { name: string; width: number; height: number };
const VIEWPORTS: Viewport[] = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'medium', width: 820, height: 1180 },
  { name: 'tablet', width: 1366, height: 1024 },
];

interface Calls {
  mutations: string[];
}

async function setup(
  page: Page,
  opts: {
    watched?: string[];
    watchedDelayMs?: number;
    failWatch?: boolean;
    data?: Record<string, unknown>;
  } = {},
): Promise<Calls> {
  const calls: Calls = { mutations: [] };
  // Watching sticks, as it does on the server: the app refetches after a tap.
  let watched = opts.watched ?? ['d-frights'];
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
    if (route.request().method() === 'POST') {
      calls.mutations.push(...procedures);
      if (opts.failWatch && procedures.includes('discover.watchlist')) {
        const error = { json: { message: 'boom', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 } } };
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify(isBatch ? [{ error }] : { error }),
        });
        return;
      }
      const id = (route.request().postData() ?? '').match(/d-[a-z]+/)?.[0];
      if (id && procedures.includes('discover.watchlist')) watched = [...watched, id];
      if (id && procedures.includes('discover.unwatchlist')) watched = watched.filter((w) => w !== id);
    }

    const inputs = JSON.parse(url.searchParams.get('input') ?? '{}');
    const dataFor = (proc: string, index: number): unknown => {
      if (opts.data && proc in opts.data) {
        const input = (isBatch ? inputs[index] : inputs)?.json ?? {};
        const full = opts.data[proc] as { items?: unknown[] };
        // The offline warm-up asks for a short page. The server never gives
        // it as many rows as a capped feed has; equal lengths would let the
        // warm-up replace the screen's feed.
        const isWarmup = input.limit === 12 || input.perRegionLimit === 8;
        return isWarmup && full.items ? { ...full, items: full.items.slice(0, 1) } : full;
      }
      switch (proc) {
        case 'discover.followedFeed':
          return { items: FOLLOWED_ITEMS, nextCursor: null };
        case 'discover.followedArtistsFeed':
          return { items: FOLLOWED_ITEMS.slice(0, 2), nextCursor: null };
        case 'discover.nearbyFeed':
          return { items: [], hasRegions: false, nextCursors: {} };
        case 'discover.digestFeed':
          return { items: FOLLOWED_ITEMS.filter((i) => i.id === 'd-melissa') };
        case 'discover.watchedAnnouncementIds':
          return watched;
        case 'discover.savedShows':
          return [];
        case 'discover.ingestStatus':
          return { venueIds: [], performerIds: [], regionIds: [] };
        case 'preferences.get':
          return {
            regions: [],
            preferences: { compactMode: false },
            notifications: { email: false, push: false },
            emailDigest: { enabled: false },
          };
        case 'venues.followed':
          return FOLLOWED_VENUES;
        case 'performers.followed':
          return [{ id: 'p-june', name: 'June McDoom' }];
        case 'discover.watchlist':
        case 'discover.unwatchlist':
          return { ok: true };
        default:
          return null;
      }
    };

    const results = procedures.map((p, i) => ({ result: { data: { json: dataFor(p, i) } } }));
    if (opts.watchedDelayMs && procedures.includes('discover.watchedAnnouncementIds')) {
      await new Promise((resolve) => setTimeout(resolve, opts.watchedDelayMs));
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
  return calls;
}

async function openDiscover(page: Page): Promise<void> {
  await page.goto('/discover');
  await expect(page.getByTestId('discover-row-d-june').first()).toBeVisible({ timeout: 10_000 });
}

/** Opens the filter sheet, and one of its lists when asked. */
async function openFilters(page: Page, facet?: 'venues' | 'artists' | 'regions'): Promise<void> {
  await page.getByTestId('discover-filters').click();
  if (facet) await page.getByTestId(`discover-filter-${facet}`).click();
}

/** Opens a row's sheet: a tap beside its Watch button. */
async function openRow(page: Page, id: string): Promise<void> {
  await page.getByTestId(`discover-row-${id}`).first().click({ position: { x: 60, y: 24 } });
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return Math.max(root.scrollWidth, document.body.scrollWidth) - window.innerWidth;
  });
  expect(overflow).toBeLessThanOrEqual(0);
}

async function closeSheet(page: Page): Promise<void> {
  // react-native-web only acts on Escape once the modal has role=dialog.
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('announcement-action-ticketed')).toHaveCount(0, { timeout: 3_000 });
}

for (const vp of VIEWPORTS) {
  test.describe(`discover datebook at ${vp.name} (${vp.width}x${vp.height})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('every control is reachable', async ({ page }) => {
      await setup(page);
      await openDiscover(page);

      await expect(page.getByTestId('discover-search-button').first()).toBeVisible();
      await expect(page.getByTestId('discover-day-picker')).toBeVisible();
      if (vp.name === 'tablet') {
        // The panel beside the list holds the same lists, and search stays open.
        await expect(page.getByTestId('discover-search-input').first()).toBeVisible();
        await expect(page.getByTestId('discover-follow-venues')).toBeVisible();
        await expect(page.getByTestId('discover-option-venue-echo')).toBeVisible();
      } else {
        await expect(page.getByTestId('discover-search-input')).toHaveCount(0);
      }
      await openFilters(page);
      for (const key of ['new', 'venues', 'artists', 'regions']) {
        await expect(page.getByTestId(`discover-filter-${key}`)).toBeVisible();
      }
      await expect(page.getByTestId('discover-kind-option-comedy')).toBeVisible();
      // Nothing to clear yet.
      await expect(page.getByTestId('discover-filter-all')).toHaveCount(0);
      await page.getByTestId('discover-menu-done').click();
      await expect(page.getByTestId('discover-filters-panel')).toHaveCount(0);

      // Day sections head the date-sorted feed.
      await expect(page.getByTestId('discover-day-section-0').first()).toBeVisible();

      // Row: Watch is the only button; a tap anywhere else opens the sheet.
      const row = page.getByTestId('discover-row-d-june').first();
      await expect(row.getByLabel('Watch June McDoom')).toBeVisible();
      await expect(
        page.getByTestId('discover-row-d-frights').first().getByLabel('Stop watching The Frights'),
      ).toBeVisible();
      await expect(row.getByRole('button')).toHaveCount(1);
      const target = (await row.getByRole('button').boundingBox())!;
      expect(target.height).toBeGreaterThanOrEqual(44);
      await openRow(page, 'd-june');
      await expect(page.getByTestId('announcement-action-ticketed').first()).toBeVisible();
      await expect(page.getByTestId('announcement-action-watch').first()).toBeVisible();
      await expect(page.getByTestId('announcement-action-buy-tickets').first()).toBeVisible();
      await closeSheet(page);

      // Long content wraps instead of overflowing.
      await expect(page.getByTestId('discover-row-d-long').first()).toBeVisible();
      await expectNoHorizontalScroll(page);

      const box = await row.boundingBox();
      expect(box).not.toBeNull();
      if (vp.name === 'medium') {
        expect(box!.width).toBeLessThanOrEqual(720);
      }
      if (vp.name === 'tablet') {
        await expect(page.getByTestId('discover-following-panel').first()).toBeVisible();
      } else {
        await expect(page.getByTestId('discover-following-panel')).toHaveCount(0);
      }
    });
  });
}

test('long-press on a row opens the same sheet as a tap', async ({ page }) => {
  await setup(page);
  await openDiscover(page);
  const row = page.getByTestId('discover-row-d-melissa').first();
  const box = await row.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + 80, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  await expect(page.getByTestId('announcement-action-ticketed').first()).toBeVisible();
});

test('Watch toggles from the row, with Undo', async ({ page }) => {
  const calls = await setup(page, { watched: [] });
  await openDiscover(page);
  const row = page.getByTestId('discover-row-d-june').first();
  await row.getByLabel('Watch June McDoom').click();
  await expect(row.getByLabel('Stop watching June McDoom')).toBeVisible();
  await expect.poll(() => calls.mutations).toContain('discover.watchlist');
  // The tap on Watch must not also open the row's sheet.
  await expect(page.getByTestId('announcement-action-ticketed')).toHaveCount(0);
  await expect(page.getByText('Watching June McDoom')).toBeVisible();
  await page.getByText('Undo').click();
  await expect(row.getByLabel('Watch June McDoom')).toBeVisible();
  await expect.poll(() => calls.mutations).toContain('discover.unwatchlist');
});

test('the days, the calendar and search reach any show; no match offers the whole catalog', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await openDiscover(page);
  await page.getByTestId('discover-search-button').click();
  await page.getByTestId('discover-search-input').fill('nate');
  await expect(page.getByTestId('discover-row-d-nate')).toBeVisible();
  await expect(page.getByTestId('discover-row-d-june')).toHaveCount(0);
  await page.getByTestId('discover-search-input').fill('zzz');
  await page.getByTestId('discover-search-everything').click();
  await expect(page).toHaveURL(/\/search/);
  await page.goBack();
  await page.getByTestId('discover-search-button').click();
  await expect(page.getByTestId('discover-search-input')).toHaveCount(0);
  // A day leaves only what is on then: here one night of a run, and a show.
  await page.getByTestId(`discover-day-${daysFromToday(2)}`).click();
  await expect(page.getByTestId('discover-row-d-melissa')).toBeVisible();
  await expect(page.getByTestId('discover-row-d-nate')).toBeVisible();
  await expect(page.getByTestId('discover-row-d-june')).toHaveCount(0);
  await page.getByTestId('discover-day-all').click();
  await expect(page.getByTestId('discover-row-d-june')).toBeVisible();
  await page.getByTestId('discover-day-picker').click();
  await expect(page.getByText('Pick a date')).toBeVisible();
  // No day that has passed can be picked.
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.getByTestId('date-picker-grid').getByRole('button').first()).toBeDisabled();
});

test('a notification about new shows clears a picked day', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await openDiscover(page);
  await page.getByTestId(`discover-day-${daysFromToday(1)}`).click();
  await expect(page.getByTestId('discover-row-d-melissa')).toHaveCount(0);
  // As a tap on one does: the tab is already open.
  await page.evaluate(() => {
    window.history.pushState(null, '', '/discover?tab=new');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByTestId('discover-row-d-melissa')).toBeVisible();
  await expect(page.getByTestId('discover-row-d-june')).toHaveCount(0);
});

test('a show with tickets opens instead of being unwatched', async ({ page }) => {
  const calls = await setup(page, {
    watched: ['d-june'],
    data: {
      'discover.savedShows': [{ announcementId: 'd-june', showId: 'show-june', state: 'ticketed' }],
    },
  });
  await openDiscover(page);
  await expect(
    page.getByTestId('discover-row-d-june').first().getByLabel(/watch(ing)? June McDoom/i),
  ).toHaveCount(0);
  await page.getByTestId('discover-row-show-d-june').first().click();
  await expect(page).toHaveURL(/\/show\/show-june/);
  expect(calls.mutations).not.toContain('discover.unwatchlist');
});

test('a Watch tap survives a watched-list answer already in flight', async ({ page }) => {
  const calls = await setup(page, { watched: [], watchedDelayMs: 3_000 });
  await openDiscover(page);
  const row = page.getByTestId('discover-row-d-june').first();
  const stale = page.waitForResponse((r) => r.url().includes('watchedAnnouncementIds'));
  await row.getByLabel('Watch June McDoom').click();
  await expect(row.getByLabel('Stop watching June McDoom')).toBeVisible();
  await expect.poll(() => calls.mutations).toContain('discover.watchlist');
  await stale;
  await page.waitForTimeout(300);
  await expect(row.getByLabel('Stop watching June McDoom')).toBeVisible();
});

test('a failed Watch tap before the list has loaded leaves the real list', async ({ page }) => {
  const calls = await setup(page, { watched: ['d-frights'], watchedDelayMs: 2_000, failWatch: true });
  await openDiscover(page);
  await page.getByTestId('discover-row-d-june').first().getByLabel('Watch June McDoom').click();
  await expect.poll(() => calls.mutations).toContain('discover.watchlist');
  await expect(
    page.getByTestId('discover-row-d-frights').first().getByLabel('Stop watching The Frights'),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    page.getByTestId('discover-row-d-june').first().getByLabel('Watch June McDoom'),
  ).toBeVisible();
});

test('the Venue list picks venues, and the button and count follow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await openDiscover(page);
  const button = page.getByTestId('discover-filters');
  await openFilters(page, 'venues');
  await expect(page.getByTestId('discover-menu-venues')).toBeVisible();

  // The search narrows the menu, not the feed.
  await page.getByTestId('discover-menu-venues-search').fill('encore');
  await expect(page.getByTestId('discover-option-venue-echo')).toHaveCount(0);
  await page.getByTestId('discover-option-venue-encore').click();
  await expect(page.getByTestId('discover-menu-done')).toHaveText('Show 1 show');

  await page.getByTestId('discover-menu-venues-search').fill('');
  await page.getByTestId('discover-option-venue-echoplex').click();
  await page.getByTestId('discover-menu-done').click();
  await expect(page.getByTestId('discover-menu-venues')).toHaveCount(0);

  await expect(button).toHaveText('Filters1');
  await expect(page.getByTestId('discover-row-d-nate')).toBeVisible();
  await expect(page.getByTestId('discover-row-d-frights')).toBeVisible();
  await expect(page.getByTestId('discover-row-d-june')).toHaveCount(0);
  await expect(page.getByTestId('discover-summary')).toContainText(
    '3 shows at Encore Theater or Echoplex',
  );

  // Menus narrow each other: June McDoom isn't at either venue.
  await openFilters(page, 'artists');
  await page.getByTestId('discover-option-p-june').click();
  await page.getByTestId('discover-menu-done').click();
  await expect(page.getByText(/^No upcoming shows at Encore Theater or Echoplex with June McDoom/)).toBeVisible();
  await openFilters(page);
  await expect(page.getByTestId('discover-filter-venues')).toHaveText('Venue2 venues');
  await page.getByTestId('discover-filter-venues-clear').click();
  await page.getByTestId('discover-menu-done').click();
  await expect(page.getByTestId('discover-row-d-june')).toBeVisible();
  await expect(page.getByTestId('discover-row-d-nate')).toHaveCount(0);

  await openFilters(page);
  await page.getByTestId('discover-filter-all').click();
  await page.getByTestId('discover-menu-done').click();
  await expect(button).toHaveText('Filters');
  await expect(page.getByTestId('discover-row-d-nate')).toBeVisible();
});

test('New keeps the shows in the daily digest', async ({ page }) => {
  await setup(page);
  await openDiscover(page);
  await expect(page.getByTestId('discover-row-d-melissa').getByText('New')).toBeVisible();
  await openFilters(page);
  await page.getByTestId('discover-filter-new').click();
  await page.getByTestId('discover-menu-done').click();
  await expect(page.getByTestId('discover-row-d-melissa')).toBeVisible();
  await expect(page.getByTestId('discover-row-d-june')).toHaveCount(0);
  await expect(page.getByTestId('discover-summary')).toContainText('1 new show');
});

test('a venue can be unfollowed from its row in the menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await setup(page);
  await openDiscover(page);
  await openFilters(page, 'venues');
  await page.getByLabel('More actions for Encore Theater').click();
  // The menu goes first; the action sheet follows it.
  await expect(page.getByTestId('discover-chip-rename')).toBeVisible();
  await expect(page.getByTestId('discover-menu-venues')).toHaveCount(0);
  await page.getByTestId('discover-chip-unfollow').click();
  await expect.poll(() => calls.mutations).toContain('venues.unfollow');
});

test('renaming a venue opens once the action sheet has gone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await openDiscover(page);
  await openFilters(page, 'venues');
  await page.getByLabel('More actions for Encore Theater').click();
  await page.getByTestId('discover-chip-rename').click();
  await expect(page.getByTestId('discover-chip-rename')).toHaveCount(0);
  await expect(page.getByTestId('rename-venue-input')).toHaveValue('Encore Theater');
});

test('capped feeds: the list stops at the cap, New and a whole region do not', async ({ page }) => {
  const region = (id: string, cityName: string, latitude: number, longitude: number) => ({
    id,
    cityName,
    latitude,
    longitude,
    radiusMiles: 25,
    active: true,
  });
  const nearby = (id: string, days: number, regionId: string, latitude: number, longitude: number) =>
    ({
      ...item({
        id,
        showDate: daysFromToday(days),
        kind: 'concert',
        headliner: id,
        venue: { id: `v-${id}`, name: `Hall ${id}`, city: 'Town', latitude, longitude },
        venueId: `v-${id}`,
      }),
      regionId,
    });
  await setup(page, {
    data: {
      // Followed venues are cut off after tomorrow, Los Angeles two days later.
      // Portland is whole.
      'discover.followedFeed': { items: FOLLOWED_ITEMS.slice(0, 3), nextCursor: 'more' },
      'discover.nearbyFeed': {
        items: [nearby('n-la', 3, 'la', 34.05, -118.24), nearby('n-pdx', 9, 'pdx', 45.52, -122.68)],
        hasRegions: true,
        nextCursors: { la: 'more' },
      },
      'discover.digestFeed': {
        items: [{ ...FOLLOWED_ITEMS[6], reason: 'venue', onSaleSoon: false }],
      },
      'preferences.get': {
        regions: [
          region('la', 'Los Angeles', 34.05, -118.24),
          region('pdx', 'Portland', 45.52, -122.68),
        ],
        preferences: { compactMode: false },
        notifications: { email: false, push: false },
        emailDigest: { enabled: false },
      },
    },
  });
  await openDiscover(page);
  await expect(page.getByText(/^Showing shows through/)).toBeVisible();
  await expect(page.getByTestId('discover-row-n-la')).toHaveCount(0);

  await openFilters(page);
  await page.getByTestId('discover-filter-new').click();
  await expect(page.getByTestId('discover-row-d-cancelled')).toBeVisible();
  await page.getByTestId('discover-filter-new').click();

  await page.getByTestId('discover-filter-regions').click();
  await page.getByTestId('discover-option-pdx').click();
  await page.getByTestId('discover-menu-done').click();
  await expect(page.getByTestId('discover-row-n-pdx')).toBeVisible();
  await expect(page.getByText(/^Showing shows through/)).toHaveCount(0);
});

test('tablet Following panel filters the list and switches kinds', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 1024 });
  await setup(page);
  await openDiscover(page);
  const panel = page.getByTestId('discover-following-panel').first();
  await panel.getByTestId('discover-option-venue-encore').click();
  await expect(page.getByTestId('discover-row-d-nate').first()).toBeVisible();
  await expect(page.getByTestId('discover-row-d-june')).toHaveCount(0);
  await expect(page.getByTestId('discover-filters')).toHaveText('Filters1');
  await panel.getByRole('button', { name: 'Artists' }).click();
  await expect(panel.getByTestId('discover-option-p-june')).toBeVisible();
  await openFilters(page);
  await page.getByTestId('discover-filter-all').click();
  await page.getByTestId('discover-menu-done').click();
  await expect(page.getByTestId('discover-row-d-june').first()).toBeVisible();
  await panel.getByRole('button', { name: 'Venues' }).click();
  await panel.getByLabel('More actions for Encore Theater').click();
  await expect(page.getByText(/Unfollow/i).first()).toBeVisible();
});

const SHOTS_DIR = process.env.DISCOVER_SHOTS_DIR;
const SHOTS_LABEL = process.env.DISCOVER_SHOTS_LABEL ?? 'after';

test.describe('discover screenshots', () => {
  test.skip(!SHOTS_DIR, 'set DISCOVER_SHOTS_DIR to capture');

  const shots: Viewport[] = [
    { name: 'phone', width: 390, height: 844 },
    { name: 'ipad-portrait', width: 820, height: 1180 },
    { name: 'ipad-landscape', width: 1366, height: 1024 },
  ];
  for (const theme of ['light', 'dark'] as const) {
    for (const vp of shots) {
      test(`${theme} ${vp.name}`, async ({ page }) => {
        mkdirSync(SHOTS_DIR!, { recursive: true });
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await setup(page);
        await page.goto('/discover');
        await expect(page.getByText('June McDoom').first()).toBeVisible({ timeout: 10_000 });
        await page.waitForTimeout(600);
        const base = `discover-${theme}-${vp.width}x${vp.height}-${SHOTS_LABEL}`;
        await page.screenshot({ path: join(SHOTS_DIR!, `${base}.png`), animations: 'disabled' });
        await openRow(page, 'd-frights');
        await expect(page.getByTestId('announcement-action-ticketed').first()).toBeVisible();
        await page.waitForTimeout(500);
        await page.screenshot({
          path: join(SHOTS_DIR!, `${base}-sheet.png`),
          animations: 'disabled',
        });
        await closeSheet(page);
        await openFilters(page, 'venues');
        await page.getByTestId('discover-option-venue-echoplex').last().click();
        await page.waitForTimeout(500);
        await page.screenshot({
          path: join(SHOTS_DIR!, `${base}-menu.png`),
          animations: 'disabled',
        });
      });
    }
  }
});

test('rotating across 900pt keeps the open sheet and the selected filter', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await setup(page);
  await openDiscover(page);
  // Medium: pick a venue in the menu, then open a row's sheet.
  await openFilters(page, 'venues');
  await page.getByTestId('discover-option-venue-encore').click();
  await page.getByTestId('discover-menu-done').click();
  await expect(page.getByTestId('discover-menu-venues')).toHaveCount(0);
  await expect(page.getByTestId('discover-row-d-june')).toHaveCount(0);
  await openRow(page, 'd-nate');
  await expect(page.getByTestId('announcement-action-ticketed').first()).toBeVisible();

  // Rotate to landscape (tablet): the sheet stays open and centred, the
  // filter survives into the Following panel.
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.waitForTimeout(400);
  const sheetAction = page.getByTestId('announcement-action-ticketed').first();
  await expect(sheetAction).toBeVisible();
  const box = await sheetAction.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThan(100);
  await closeSheet(page);
  await expect(page.getByTestId('discover-following-panel').first()).toBeVisible();
  await expect(page.getByTestId('discover-row-d-nate').first()).toBeVisible();
  await expect(page.getByTestId('discover-row-d-june')).toHaveCount(0);
});
