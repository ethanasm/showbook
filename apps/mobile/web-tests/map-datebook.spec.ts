/**
 * Datebook Map (Task 4.5, M10): every control on the Map tab is reachable
 * at phone (390x844), medium (820x1180) and tablet (1366x1024), and the
 * venue inspector takes the shape its width class calls for:
 *
 *   phone   bottom sheet across the window, three detents
 *   medium  the same sheet, capped at 480 and anchored left
 *   tablet  a floating 360 side panel
 *
 * tRPC is mocked. The web shim stands in for the native map, so pins render
 * as pressables labelled "map marker".
 *
 * Set MAP_SHOTS_DIR to also write light and dark screenshots of each class,
 * plain and with the inspector open.
 */

import { test, expect, type Page } from '@playwright/test';
import { daysFromToday, isoDaysFromToday } from './fixture-dates';

const SESSION = {
  token: 'map-datebook-token',
  user: {
    id: 'map-datebook-user',
    email: 'map-datebook@showbook.dev',
    name: 'Map Datebook',
    image: null,
  },
};

const CASTRO = {
  id: 'v-castro',
  name: 'The Castro Theatre',
  city: 'San Francisco',
  stateRegion: 'CA',
  latitude: 37.7621,
  longitude: -122.4348,
  photoUrl: null,
};
const FILLMORE = {
  id: 'v-fillmore',
  name: 'The Fillmore',
  city: 'San Francisco',
  stateRegion: 'CA',
  latitude: 37.784,
  longitude: -122.4331,
  photoUrl: null,
};
const FOX = {
  id: 'v-fox',
  name: 'Fox Theater',
  city: 'Oakland',
  stateRegion: 'CA',
  latitude: 37.808,
  longitude: -122.2701,
  photoUrl: null,
};
const GREEK = {
  id: 'v-greek',
  name: 'Greek Theatre',
  city: 'Los Angeles',
  stateRegion: 'CA',
  latitude: 34.1197,
  longitude: -118.2965,
  photoUrl: null,
};
const PANTAGES = {
  id: 'v-pantages',
  name: 'Hollywood Pantages Theatre',
  city: 'Los Angeles',
  stateRegion: 'CA',
  latitude: 34.1022,
  longitude: -118.3254,
  photoUrl: null,
};

type Venue = typeof CASTRO;

function show(
  id: string,
  venue: Venue,
  kind: string,
  days: number,
  headliner: string,
  seat: string | null,
  price: string | null,
) {
  return {
    id,
    kind,
    state: days < 0 ? 'past' : 'ticketed',
    date: isoDaysFromToday(days),
    seat,
    pricePaid: price,
    ticketCount: 1,
    venue,
    headlinerName: headliner,
    headlinerId: `p-${id}`,
    headlinerImageUrl: null,
  };
}

export const MAP_SHOWS = [
  show('s1', CASTRO, 'concert', -40, 'Wolf Parade', 'Orch K', '71'),
  show('s2', CASTRO, 'comedy', -120, 'Fred Armisen', 'General', '45'),
  show('s3', CASTRO, 'concert', -300, 'Beach House', 'Orch M', '68'),
  show('s4', CASTRO, 'concert', -420, 'Japanese Breakfast', 'Mezz B', '58'),
  show('s5', FILLMORE, 'concert', -60, 'Big Thief', 'GA', '55'),
  show('s6', FILLMORE, 'concert', -500, 'Alvvays', 'GA', '42'),
  show('s7', FOX, 'theatre', -90, 'Hadestown', 'Orch 12', '120'),
  show('s8', GREEK, 'festival', -200, 'Desert Daze', null, '250'),
  show('s9', PANTAGES, 'theatre', 30, 'The Book of Mormon', 'Orch F', '140'),
  show('s10', GREEK, 'concert', 60, 'Phoebe Bridgers', 'Sec B', '95'),
];

const MAP_FEED = [
  {
    ...show('a1', FOX, 'concert', 45, 'Caroline Polachek', null, null),
    state: 'discoverable',
    ticketUrl: 'https://example.com/tickets',
    runStartDate: daysFromToday(45),
    runEndDate: daysFromToday(45),
    performanceDates: [daysFromToday(45)],
  },
];

const REGIONS = [
  { id: 'r-sf', cityName: 'San Francisco', radiusMiles: 25, active: true, latitude: 37.77, longitude: -122.42 },
  { id: 'r-la', cityName: 'Los Angeles', radiusMiles: 25, active: true, latitude: 34.05, longitude: -118.24 },
];

async function seedMap(page: Page, overrides: Record<string, unknown> = {}): Promise<void> {
  const stubs: Record<string, unknown> = {
    'shows.listForMap': MAP_SHOWS,
    'discover.mapFeed': MAP_FEED,
    'discover.watchedAnnouncementIds': [],
    'discover.savedShows': [],
    'preferences.get': {
      regions: REGIONS,
      notifications: { email: false, push: false },
      emailDigest: { enabled: false },
    },
    ...overrides,
  };
  await page.addInitScript(
    ({ token, userJson }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    },
    { token: SESSION.token, userJson: JSON.stringify(SESSION.user) },
  );
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedurePath = url.pathname.split('/api/trpc/')[1] ?? '';
    const baseProcedure = procedurePath.split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];
    const dataFor = (proc: string): unknown => {
      if (proc in stubs) return stubs[proc];
      if (proc.startsWith('discover.')) return { items: [], hasRegions: false, nextCursor: null };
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

const SIZES = {
  phone: { width: 390, height: 844 },
  medium: { width: 820, height: 1180 },
  tablet: { width: 1366, height: 1024 },
} as const;

type SizeName = keyof typeof SIZES;

async function openMap(page: Page, size: SizeName, overrides: Record<string, unknown> = {}): Promise<void> {
  await page.setViewportSize(SIZES[size]);
  await seedMap(page, overrides);
  await page.goto('/(tabs)/map');
  await expect(page.getByLabel('map marker').first()).toBeVisible({ timeout: 15_000 });
}

/**
 * Opens the inspector on `venueName`: its own pin, or the aggregate that
 * holds it narrowed to it with the venue filter. At the fitted zoom the San
 * Francisco and Oakland venues share one aggregate pin.
 */
async function openVenue(page: Page, venueName: string): Promise<void> {
  const markers = page.getByLabel('map marker');
  const n = await markers.count();
  for (let i = 0; i < n; i += 1) {
    await markers.nth(i).click();
    const inspector = page.getByTestId('map-inspector');
    await expect(inspector).toBeVisible();
    const title = page.getByTestId('map-inspector-title');
    if ((await title.first().innerText()).includes(venueName)) return;
    const chip = inspector.getByRole('button', { name: new RegExp(`^${venueName} \\(`) });
    if ((await chip.count()) > 0) {
      await chip.first().click();
      await expect(title.first()).toHaveText(venueName);
      return;
    }
    await page.getByTestId('map-inspector-close').click();
  }
  throw new Error(`no pin opened ${venueName}`);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const w = window.innerWidth;
    const root = document.getElementById('root');
    return Math.max(document.body.scrollWidth, root?.scrollWidth ?? 0) - w;
  });
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0);
}

for (const size of Object.keys(SIZES) as SizeName[]) {
  test.describe(`map at ${size}`, () => {
    test('header and layer controls are reachable', async ({ page }) => {
      await openMap(page, size);
      await expect(page.getByText('Map', { exact: true }).first()).toBeVisible();
      for (const label of ['My shows', 'Past', 'Upcoming', 'Discoverable']) {
        await expect(page.getByRole('button', { name: new RegExp(`^${label} \\(`) })).toBeVisible();
      }
      await expect(page.getByTestId('map-filter-button')).toBeVisible();
      await expect(page.getByTestId('search-button')).toBeVisible();
      await expect(page.getByTestId('me-button')).toBeVisible();
      await expect(page.getByLabel('Focus map on San Francisco')).toBeVisible();
      await expect(page.getByLabel('Focus map on Los Angeles')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test('the kind menu narrows the plotted set', async ({ page }) => {
      await openMap(page, size);
      await expect(page.getByText(/^4 venues$/)).toBeVisible();
      await page.getByTestId('map-filter-button').click();
      await expect(page.getByTestId('map-kind-menu')).toBeVisible();
      // Desert Daze at the Greek is the only past festival.
      await page.getByTestId('map-kind-option-festival').click();
      await expect(page.getByTestId('map-kind-menu')).toHaveCount(0);
      await expect(page.getByText(/^1 venue$/)).toBeVisible();
    });

    test('layer chips switch the plotted set', async ({ page }) => {
      await openMap(page, size);
      // Past is the default layer: Castro, Fillmore, Fox and Greek.
      await expect(page.getByText(/^4 venues$/)).toBeVisible();
      await page.getByRole('button', { name: /^Upcoming \(2\)/ }).click();
      await expect(page.getByText(/^2 venues$/)).toBeVisible();
      await page.getByRole('button', { name: /^My shows \(10\)/ }).click();
      await expect(page.getByText(/^5 venues$/)).toBeVisible();
      await page.getByRole('button', { name: /^Discoverable \(1\)/ }).click();
      await expect(page.getByText(/^1 venue$/)).toBeVisible();
    });

    test('a venue pin opens the inspector with every control', async ({ page }) => {
      await openMap(page, size);
      await openVenue(page, 'The Castro Theatre');
      const inspector = page.getByTestId('map-inspector');
      await expect(inspector).toBeVisible();
      await expect(inspector.getByText('Selected')).toBeVisible();
      for (const stat of ['Shows', 'Artists', 'Spent']) {
        await expect(inspector.getByText(stat, { exact: true })).toBeVisible();
      }
      await expect(inspector.getByText('All visits')).toBeVisible();
      await expect(inspector.getByText('Wolf Parade')).toBeVisible();
      await expect(inspector.getByLabel('Open The Castro Theatre')).toBeVisible();
      await expect(page.getByTestId('map-inspector-close')).toBeVisible();
      await expectNoHorizontalOverflow(page);

      const box = (await inspector.boundingBox())!;
      const vp = SIZES[size];
      if (size === 'phone') {
        expect(box.x).toBeLessThanOrEqual(1);
        expect(box.width).toBeGreaterThanOrEqual(vp.width - 1);
      } else if (size === 'medium') {
        expect(box.width).toBeLessThanOrEqual(480);
        expect(box.x).toBeLessThan(vp.width / 2 - box.width / 2);
      } else {
        expect(box.width).toBeLessThanOrEqual(380);
        expect(box.x + box.width).toBeGreaterThan(vp.width - 40);
      }

      await page.getByTestId('map-inspector-close').click();
      await expect(inspector).toHaveCount(0);
    });

    test('an aggregate pin shows the venue filter and zoom', async ({ page }) => {
      await openMap(page, size);
      // At the fitted continental zoom the two LA venues share one cell.
      await page.getByRole('button', { name: /^My shows \(/ }).click();
      const markers = page.getByLabel('map marker');
      const n = await markers.count();
      let found = false;
      for (let i = 0; i < n && !found; i += 1) {
        await markers.nth(i).click();
        if ((await page.getByText('Zoom in on map').count()) > 0) found = true;
        else await page.getByTestId('map-inspector-close').click();
      }
      expect(found, 'an aggregate pin exists').toBe(true);
      const inspector = page.getByTestId('map-inspector');
      await expect(inspector.getByRole('button', { name: /^All venues \(/ })).toBeVisible();
      await expect(inspector.getByText('Venues', { exact: true })).toBeVisible();
    });
  });
}

for (const size of ['phone', 'tablet'] as const) {
  test(`a show on another stage is named and not pinned, at ${size}`, async ({ page }) => {
    const offsite = {
      ...show('s11', CASTRO, 'theatre', 1, 'Perfect Daughter', 'GA', null),
      // What the server sends: no coordinates for a show that has a place.
      venue: { ...CASTRO, id: 'v-sfp', name: 'San Francisco Playhouse', latitude: null, longitude: null },
      place: { name: 'Creativity Theater', address: '221 4th Street' },
    };
    await openMap(page, size, { 'shows.listForMap': [...MAP_SHOWS, offsite] });
    await expect(page.getByTestId('map-off')).toHaveCount(0);
    await page.getByRole('button', { name: /^Upcoming \(3\)/ }).click();
    await expect(page.getByText(/^2 venues$/)).toBeVisible();
    const note = page.getByTestId('map-off');
    await expect(note).toHaveText('Perfect Daughter is at Creativity Theater, which isn’t on the map.');
    await expectNoHorizontalOverflow(page);
    if (process.env.MAP_SHOTS_DIR) await page.screenshot({ path: `${process.env.MAP_SHOTS_DIR}/app-${size}.png` });
    await note.click();
    await expect(page).toHaveURL(/\/show\/s11/);
  });
}

test('phone inspector moves between its three detents', async ({ page }) => {
  await openMap(page, 'phone');
  await openVenue(page, 'The Castro Theatre');
  const inspector = page.getByTestId('map-inspector');
  const handle = page.getByTestId('map-inspector-handle');
  const heightOf = async () => {
    await page.waitForTimeout(350); // the settle animation
    return (await inspector.boundingBox())!.height;
  };
  // The Castro opens from an aggregate, which starts at full height.
  await expect(handle).toHaveAttribute('aria-label', /^Venue details at full height/);
  const full = await heightOf();
  await handle.click();
  await expect(handle).toHaveAttribute('aria-label', /^Venue details at peek/);
  const peek = await heightOf();
  await handle.click();
  await expect(handle).toHaveAttribute('aria-label', /^Venue details at half height/);
  const half = await heightOf();
  expect(peek).toBeLessThan(half);
  expect(half).toBeLessThan(full);
  await handle.click();
  await expect(handle).toHaveAttribute('aria-label', /^Venue details at full height/);
});

test('rotating an iPad with the inspector open re-presents it', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await seedMap(page);
  await page.goto('/(tabs)/map');
  await expect(page.getByLabel('map marker').first()).toBeVisible({ timeout: 15_000 });
  await openVenue(page, 'The Castro Theatre');
  await page.setViewportSize({ width: 1180, height: 820 });
  const inspector = page.getByTestId('map-inspector');
  // The sheet re-presents as the side panel, keeping the venue it was on.
  await expect
    .poll(async () => (await inspector.boundingBox())?.width ?? Infinity)
    .toBeLessThanOrEqual(380);
  const box = (await inspector.boundingBox())!;
  expect(box.x + box.width).toBeGreaterThan(1180 - 40);
  await expect(page.getByTestId('map-inspector-title')).toHaveText('The Castro Theatre');
  await expectNoHorizontalOverflow(page);
});

test('a discoverable row opens the announcement actions', async ({ page }) => {
  await openMap(page, 'phone');
  await page.getByRole('button', { name: /^Discoverable \(/ }).click();
  await page.getByLabel('map marker').first().click();
  // Tap the row's date column: the headliner text inside it links to the artist.
  // Labelled like the other announcement rows: "title, Kind, date, place".
  await page
    .getByRole('button', { name: /^Caroline Polachek, Concert, / })
    .click({ position: { x: 24, y: 20 } });
  await expect(page.getByText(/Buy tickets|Save to watchlist|I have tickets/).first()).toBeVisible();
  // Same header as the announcement's sheet on Discover.
  await expect(page.getByTestId('announcement-action-title')).toHaveText('Caroline Polachek');
});

// ---------------------------------------------------------------------------
// Screenshots (opt-in). Uses only selectors that exist before and after the
// rebuild, so it can capture the old screen too.
// ---------------------------------------------------------------------------

const shotsDir = process.env.MAP_SHOTS_DIR;

test.describe('map screenshots', () => {
  test.skip(!shotsDir, 'set MAP_SHOTS_DIR to capture');
  for (const scheme of ['light', 'dark'] as const) {
    for (const size of Object.keys(SIZES) as SizeName[]) {
      test(`${size} ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await openMap(page, size);
        await page.getByRole('button', { name: /^my shows \(/i }).click();
        await page.waitForTimeout(600);
        const tag = `${size}-${SIZES[size].width}x${SIZES[size].height}-${scheme}`;
        await page.screenshot({ path: `${shotsDir}/${tag}.png` });
        const markers = page.getByLabel('map marker');
        const n = await markers.count();
        for (let i = 0; i < n; i += 1) {
          await markers.nth(i).click();
          await page.waitForTimeout(400);
          if ((await page.getByText('The Castro Theatre').count()) > 0) break;
          await page.keyboard.press('Escape');
          const close = page.getByTestId('map-inspector-close');
          if ((await close.count()) > 0) await close.first().click();
          await page.waitForTimeout(300);
        }
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${shotsDir}/${tag}-inspector.png` });
      });
    }
  }
});
