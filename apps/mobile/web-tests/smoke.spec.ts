import { test, expect } from '@playwright/test';

// Smoke coverage for the headless web verification loop. These tests
// don't try to be a full e2e suite — the real e2e gate is still
// Android + Maestro on the self-hosted runner. They exist so we can
// catch the loudest regressions (app fails to mount, sign-in screen
// missing, signed-in app fails to render the tab bar) before pushing.

test.describe('mobile web smoke', () => {
  test('boots to the sign-in screen', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    // The auth gate's "Sign in with Google" button is the canonical
    // signed-out anchor used by the Maestro flows too.
    await expect(page.getByText('Sign in with Google')).toBeVisible({
      timeout: 15_000,
    });
    expect(errors, `pageerror events: ${errors.join('\n')}`).toEqual([]);
  });

  test('renders the tab shell when a session is pre-seeded', async ({ page }) => {
    const token = 'web-shim-test-token';
    const user = {
      id: 'web-shim-user',
      email: 'web-shim@showbook.dev',
      name: 'Web Shim',
      image: null,
    };

    // The expo-secure-store shim is localStorage-backed (see
    // web-shims/expo-secure-store.js), so seeding the keys here is the
    // web equivalent of Maestro's debug-deeplink seed step.
    await page.addInitScript(
      ({ token, userJson }) => {
        window.localStorage.setItem('secureStore::showbook.auth.token', token);
        window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
        window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
      },
      { token, userJson: JSON.stringify(user) },
    );

    await page.goto('/');

    // The signed-in shell renders the 5-tab bar. Scope to the tablist
    // and take `.first()` since some labels also appear as per-screen
    // header text (e.g. the "Discover" header on the Discover tab).
    // The presence of the tablist + tabs is enough to confirm the app
    // routed past the auth gate.
    const tabs = page.getByRole('tablist').first();
    await expect(tabs).toBeVisible({ timeout: 15_000 });
    await expect(tabs.getByRole('tab', { name: 'Home' }).first()).toBeVisible();
    await expect(tabs.getByRole('tab', { name: 'Shows' }).first()).toBeVisible();
    await expect(tabs.getByRole('tab', { name: 'Map' }).first()).toBeVisible();
    await expect(tabs.getByRole('tab', { name: 'Discover' }).first()).toBeVisible();

    // And the sign-in screen should be gone.
    await expect(page.getByText('Sign in with Google')).toBeHidden();
  });
});

// ---------------------------------------------------------------------------
// Datebook tab shell + primitives (Task 3.3). One case per width class:
// phone (390), medium (820, iPad portrait) and tablet (1366, iPad
// landscape). The tRPC stub mirrors tablet-split-view.spec.ts.
// ---------------------------------------------------------------------------

const DATEBOOK_SESSION = {
  token: 'datebook-shell-token',
  user: {
    id: 'datebook-shell-user',
    email: 'datebook@showbook.dev',
    name: 'Datebook Tester',
    image: null,
  },
};

const DATEBOOK_VENUE = {
  id: 'sb-venue-fox',
  name: 'Fox Theater',
  city: 'Oakland',
  stateRegion: 'CA',
  country: 'US',
  latitude: 37.808,
  longitude: -122.272,
  googlePlaceId: null,
  photoUrl: null,
};

const DATEBOOK_SHOW = {
  id: 'sb-show-midnight',
  userId: DATEBOOK_SESSION.user.id,
  kind: 'concert',
  state: 'past',
  date: '2026-05-09',
  endDate: null,
  seat: 'GA',
  pricePaid: '55',
  ticketCount: 1,
  productionName: null,
  coverImageUrl: null,
  tourName: null,
  notes: null,
  rating: null,
  source: 'manual',
  ticketmasterId: null,
  ticketUrl: null,
  createdAt: '2026-04-01T18:00:00.000Z',
  updatedAt: '2026-05-10T18:00:00.000Z',
  venue: DATEBOOK_VENUE,
  showPerformers: [
    {
      showId: 'sb-show-midnight',
      performerId: 'sb-performer-midnight',
      role: 'headliner',
      sortOrder: 0,
      characterName: null,
      performer: { id: 'sb-performer-midnight', name: 'The Midnight', imageUrl: null },
    },
  ],
  setlists: null,
};

const DATEBOOK_STUBS: Record<string, unknown> = {
  'shows.list': [DATEBOOK_SHOW],
  'shows.detail': DATEBOOK_SHOW,
  'shows.songBadges': { badges: {}, titleToSongId: {} },
  'setlistIntel.trackPreviewsForShow': { previews: {} },
  'media.listForShow': [],
  'shows.listForMap': [],
  'discover.watchedAnnouncementIds': [],
  'discover.savedShows': [],
};

async function seedDatebook(
  page: import('@playwright/test').Page,
  overrides: Record<string, unknown> = {},
): Promise<void> {
  const stubs = { ...DATEBOOK_STUBS, ...overrides };
  await page.addInitScript(
    ({ token, userJson }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    },
    { token: DATEBOOK_SESSION.token, userJson: JSON.stringify(DATEBOOK_SESSION.user) },
  );
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedurePath = url.pathname.split('/api/trpc/')[1] ?? '';
    const baseProcedure = procedurePath.split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];
    const dataFor = (proc: string): unknown => {
      if (proc in stubs) return stubs[proc];
      if (proc.startsWith('discover.')) {
        if (proc === 'discover.mapFeed') return [];
        return { items: [], hasRegions: false, nextCursor: null };
      }
      if (
        proc === 'performers.list' ||
        proc === 'performers.followed' ||
        proc === 'venues.list' ||
        proc === 'venues.followed'
      ) {
        return [];
      }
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

async function tabBox(page: import('@playwright/test').Page, name: string) {
  const tab = page.getByRole('tablist').first().getByRole('tab', { name }).first();
  await expect(tab).toBeVisible({ timeout: 15_000 });
  const box = await tab.boundingBox();
  expect(box, `tab "${name}" has a box`).not.toBeNull();
  return box!;
}

type Box = { x: number; y: number; width: number; height: number };

const centerX = (b: Box) => b.x + b.width / 2;
const centerY = (b: Box) => b.y + b.height / 2;

/** The label text and the icon (first svg) inside a tab cell. */
async function tabParts(page: import('@playwright/test').Page, name: string) {
  const tab = page.getByRole('tablist').first().getByRole('tab', { name }).first();
  const label = (await tab.getByText(name, { exact: true }).first().boundingBox())!;
  const icon = (await tab.locator('svg').first().boundingBox())!;
  expect(label, `tab "${name}" label box`).not.toBeNull();
  expect(icon, `tab "${name}" icon box`).not.toBeNull();
  return { label, icon };
}

const TICKET_URL = 'https://www.ticketmaster.com/event/sb-test';

/**
 * Wait for the sheet panel to stop moving (the open animation, or a
 * re-presentation after a resize) and return its settled box.
 */
async function settledBox(
  locator: import('@playwright/test').Locator,
  check: (box: Box) => boolean,
): Promise<Box> {
  let last: Box | null = null;
  await expect
    .poll(
      async () => {
        last = await locator.boundingBox();
        return last !== null && check(last);
      },
      { timeout: 5_000 },
    )
    .toBe(true);
  return last!;
}

const isBottomSheet = (viewportHeight: number, minWidth: number) => (b: Box) =>
  Math.abs(b.y + b.height - viewportHeight) < 2 && b.width > minWidth;

const isFormSheet = (viewportWidth: number, viewportHeight: number) => (b: Box) =>
  Math.abs(b.width - 540) < 2 &&
  Math.abs(b.x + b.width / 2 - viewportWidth / 2) < 2 &&
  Math.abs(b.y + b.height / 2 - viewportHeight / 2) < 2;

const WATCHING_SHOW = {
  ...DATEBOOK_SHOW,
  id: 'sb-show-watching',
  state: 'watching',
  date: '2027-03-14',
  seat: null,
  pricePaid: null,
  ticketUrl: TICKET_URL,
  showPerformers: [
    {
      ...DATEBOOK_SHOW.showPerformers[0],
      showId: 'sb-show-watching',
      performerId: 'sb-performer-watching',
      performer: { id: 'sb-performer-watching', name: 'Wet Leg', imageUrl: null },
    },
  ],
};

test.describe('Datebook shell: phone (390)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('bottom tabs span the bar with the yellow Add in the middle', async ({ page }) => {
    await seedDatebook(page);
    await page.goto('/shows');
    const home = await tabBox(page, 'Home');
    const discover = await tabBox(page, 'Discover');
    // Bottom bar: every tab sits in the last ~110pt of the window, in one row.
    expect(home.y).toBeGreaterThan(844 - 110);
    expect(Math.abs(home.y - discover.y)).toBeLessThan(4);
    expect(discover.x).toBeGreaterThan(home.x + 200);
    const add = page.getByTestId('add-tab');
    await expect(add).toBeVisible();
    const addBox = (await add.boundingBox())!;
    expect(addBox.y).toBeGreaterThan(844 - 110);
    expect(addBox.width).toBeGreaterThanOrEqual(44);
    expect(addBox.height).toBeGreaterThanOrEqual(44);
    // Inline with the other tabs (no FAB lift), between Shows and Map.
    const shows = await tabBox(page, 'Shows');
    const map = await tabBox(page, 'Map');
    expect(Math.abs(centerY(addBox) - centerY(home))).toBeLessThan(4);
    expect(addBox.x).toBeGreaterThan(shows.x + shows.width - 1);
    expect(addBox.x + addBox.width).toBeLessThan(map.x + 1);
  });

  test('a show row exposes a "More actions for …" button that opens a bottom sheet', async ({
    page,
  }) => {
    await seedDatebook(page);
    await page.goto('/shows');
    const more = page.getByRole('button', { name: 'More actions for The Midnight' });
    await expect(more).toBeVisible({ timeout: 15_000 });
    const moreBox = (await more.boundingBox())!;
    expect(moreBox.width).toBeGreaterThanOrEqual(44);
    expect(moreBox.height).toBeGreaterThanOrEqual(44);

    await more.click();
    const panel = page.getByTestId('sheet-panel');
    await expect(panel).toBeVisible({ timeout: 5_000 });
    await expect(panel.getByText('Edit show')).toBeVisible();
    // Opening the sheet must not navigate to the show.
    expect(new URL(page.url()).pathname).not.toContain('/show/');
    // Once the open animation settles it's anchored to the bottom.
    await settledBox(panel, isBottomSheet(844, 385));
  });

  test('Escape closes an open sheet (web; the backdrop and back button still do too)', async ({
    page,
  }) => {
    await seedDatebook(page);
    await page.goto('/shows');
    const more = page.getByRole('button', { name: 'More actions for The Midnight' });
    await expect(more).toBeVisible({ timeout: 15_000 });
    await more.click();
    const panel = page.getByTestId('sheet-panel');
    await expect(panel).toBeVisible({ timeout: 5_000 });
    // react-native-web arms its Escape handler once the modal is the active
    // one, which is when it takes role=dialog.
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0, { timeout: 5_000 });
  });

  test('a watching row has no Ticketmaster icon; its sheet has "Get tickets"', async ({
    page,
  }) => {
    await seedDatebook(page, { 'shows.list': [DATEBOOK_SHOW, WATCHING_SHOW] });
    await page.goto('/shows');
    await page.getByText('Upcoming', { exact: true }).first().click({ timeout: 15_000 });
    const more = page.getByRole('button', { name: 'More actions for Wet Leg' });
    await expect(more).toBeVisible({ timeout: 15_000 });
    // MoreButton is the row's only icon button.
    await expect(page.getByTestId('show-card-tickets-sb-show-watching')).toHaveCount(0);

    await more.click();
    const panel = page.getByTestId('sheet-panel');
    await expect(panel).toBeVisible({ timeout: 5_000 });
    const tickets = panel.getByRole('button', { name: 'Get tickets on Ticketmaster' });
    await expect(tickets).toBeVisible();
    await expect(tickets).toHaveText(/Get tickets/);

    // It opens the row's own ticket URL (the old row icon's target).
    await page.context().route('https://www.ticketmaster.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<p>tickets</p>' }),
    );
    const popupPromise = page.waitForEvent('popup');
    await tickets.click();
    const popup = await popupPromise;
    await expect.poll(() => popup.url()).toBe(TICKET_URL);
    await popup.close();
  });

  test('Home: a show row\'s More button opens the sheet without navigating', async ({
    page,
  }) => {
    await seedDatebook(page);
    await page.goto('/');
    const more = page.getByRole('button', { name: 'More actions for The Midnight' }).first();
    await expect(more).toBeVisible({ timeout: 15_000 });
    await more.click();
    const panel = page.getByTestId('sheet-panel');
    await expect(panel).toBeVisible({ timeout: 5_000 });
    await expect(panel.getByText('Edit show')).toBeVisible();
    expect(new URL(page.url()).pathname).not.toContain('/show/');
  });

  test('Home: the sheet has the same header and "Get tickets" as on Shows', async ({ page }) => {
    await seedDatebook(page, { 'shows.list': [DATEBOOK_SHOW, WATCHING_SHOW] });
    await page.goto('/');
    const more = page.getByRole('button', { name: 'More actions for Wet Leg' }).first();
    await expect(more).toBeVisible({ timeout: 15_000 });
    await more.click();
    await expect(page.getByTestId('sheet-panel')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('show-action-sheet-title')).toHaveText('Wet Leg');
    await expect(
      page.getByRole('button', { name: 'Get tickets on Ticketmaster', exact: true }),
    ).toBeVisible();
  });

  test('a sheet open at 390 re-presents as a form sheet at 820 and back', async ({ page }) => {
    await seedDatebook(page);
    await page.goto('/shows');
    const more = page.getByRole('button', { name: 'More actions for The Midnight' });
    await expect(more).toBeVisible({ timeout: 15_000 });
    await more.click();
    const panel = page.getByTestId('sheet-panel');
    await expect(panel).toBeVisible({ timeout: 5_000 });
    await settledBox(panel, isBottomSheet(844, 385));

    // Resize without reloading: the open sheet becomes the centred form sheet.
    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(panel).toBeVisible();
    await settledBox(panel, isFormSheet(820, 1180));

    // And back to the phone: bottom-anchored again.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(panel).toBeVisible();
    await settledBox(panel, isBottomSheet(844, 385));
  });
});

test.describe('Datebook shell: small phone (375x667)', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('the five-row sheet fits: "Delete show" is fully inside the panel', async ({ page }) => {
    await seedDatebook(page, { 'shows.list': [DATEBOOK_SHOW, WATCHING_SHOW] });
    await page.goto('/shows');
    await page.getByText('Upcoming', { exact: true }).first().click({ timeout: 15_000 });
    const more = page.getByRole('button', { name: 'More actions for Wet Leg' });
    await expect(more).toBeVisible({ timeout: 15_000 });
    await more.click();
    const panel = page.getByTestId('sheet-panel');
    await expect(panel).toBeVisible({ timeout: 5_000 });
    // 8 + 60 header + 5 x 48 body + 48 chrome (no safe-area inset on web)
    // = 356. The Shows sheet carries the show header (title, date tile, Close).
    const box = await settledBox(panel, isBottomSheet(667, 370));
    expect(Math.abs(box.height - 356)).toBeLessThan(2);
    const del = (await panel.getByText('Delete show').boundingBox())!;
    expect(del.y + del.height).toBeLessThanOrEqual(box.y + box.height);
    expect(del.y + del.height).toBeLessThanOrEqual(667);
  });
});

test.describe('Datebook shell: medium (820)', () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test('bottom tabs, bar content capped at 560 and centred', async ({ page }) => {
    await seedDatebook(page);
    await page.goto('/shows');
    const home = await tabBox(page, 'Home');
    const discover = await tabBox(page, 'Discover');
    expect(home.y).toBeGreaterThan(1180 - 110);
    expect(Math.abs(home.y - discover.y)).toBeLessThan(4);
    // (820 - 560) / 2 = 130: the cells live inside [130, 690].
    expect(home.x).toBeGreaterThanOrEqual(129);
    expect(discover.x + discover.width).toBeLessThanOrEqual(691);
    // Labels sit below the icons (one column per tab), not beside.
    const { label, icon } = await tabParts(page, 'Home');
    expect(label.y).toBeGreaterThanOrEqual(icon.y + icon.height - 1);
    expect(Math.abs(centerX(label) - centerX(icon))).toBeLessThan(2);
    // Add sits inline in the bar, inside the capped 560 cell area.
    const add = (await page.getByTestId('add-tab').boundingBox())!;
    expect(Math.abs(centerY(add) - centerY(home))).toBeLessThan(4);
    expect(add.x).toBeGreaterThanOrEqual(129);
    expect(add.x + add.width).toBeLessThanOrEqual(691);
  });

  test('a sheet opens as a centred 540-wide form sheet', async ({ page }) => {
    await seedDatebook(page);
    await page.goto('/shows');
    const more = page.getByRole('button', { name: 'More actions for The Midnight' });
    await expect(more).toBeVisible({ timeout: 15_000 });
    await more.click();
    const panel = page.getByTestId('sheet-panel');
    await expect(panel).toBeVisible({ timeout: 5_000 });
    const box = await settledBox(panel, isFormSheet(820, 1180));
    // The sheet fits its rows: a past show has Edit show, Edit setlist and
    // Delete, so 8 + 60 header + 3 x 48 body + 40 form chrome = 252, with no
    // blank band.
    expect(Math.abs(box.height - 252)).toBeLessThan(2);
  });
});

test.describe('Datebook shell: tablet (1366)', () => {
  test.use({ viewport: { width: 1366, height: 1024 } });

  test('tabs render as a left rail with the yellow Add at the top', async ({ page }) => {
    await seedDatebook(page);
    await page.goto('/shows');
    const home = await tabBox(page, 'Home');
    const discover = await tabBox(page, 'Discover');
    expect(home.x).toBeLessThan(120);
    expect(discover.x).toBeLessThan(120);
    expect(discover.y).toBeGreaterThan(home.y + 40);
    const add = page.getByTestId('add-tab');
    await expect(add).toBeVisible();
    const addBox = (await add.boundingBox())!;
    expect(addBox.x).toBeLessThan(120);
    // Same column as the other rail items, and above Home (plan §3.2); the
    // rest keep their order: Home, Shows, Map, Discover.
    const shows = await tabBox(page, 'Shows');
    const map = await tabBox(page, 'Map');
    expect(Math.abs(centerX(addBox) - centerX(home))).toBeLessThan(4);
    expect(addBox.y + addBox.height).toBeLessThan(home.y + 1);
    expect(home.y).toBeLessThan(shows.y);
    expect(shows.y).toBeLessThan(map.y);
    expect(map.y).toBeLessThan(discover.y);
    // Still the yellow Add, still pressable, still routes to the Add screen.
    await expect(add).toHaveAccessibleName('Add');
    await add.click();
    await expect(page).toHaveURL(/\/add$/);
  });
});
