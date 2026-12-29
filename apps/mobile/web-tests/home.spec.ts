/**
 * Home (M2, plan Task 4.1) on the Expo Web bundle, tRPC mocked.
 *
 * - Every control the screen has is reachable at 390x844, 820x1180 and
 *   1366x1024: kind chips, search, Me, the Next up ticket and its More
 *   button, each row and its More button, long-press, See all links, the
 *   Get started checklist.
 * - The layout follows the width class: one column on phone, the lists two
 *   up on medium, ticket beside the lists on tablet.
 * - Loading-free states the mockups skip: empty logbook (Get started hub),
 *   a kind with no upcoming shows, and a failed load.
 *
 * Set HOME_SHOTS_DIR to also write light and dark screenshots of the
 * populated screen and the hub at each viewport (used for PR before/after).
 */

import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { daysFromToday, isoDaysFromToday } from './fixture-dates';

const SESSION = {
  token: 'web-shim-home-token',
  user: { id: 'web-shim-home-user', email: 'home@showbook.dev', name: 'Ethan Home', image: null },
};

function show(
  id: string,
  kind: string,
  state: string,
  date: string | null,
  headliner: string,
  venueName: string,
  city: string | null,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    kind,
    state,
    date,
    endDate: null,
    seat: null,
    pricePaid: null,
    ticketCount: 1,
    productionName: null,
    coverImageUrl: null,
    ticketUrl: null,
    userId: SESSION.user.id,
    tourName: null,
    notes: null,
    rating: null,
    source: 'manual',
    ticketmasterId: null,
    setlists: null,
    createdAt: isoDaysFromToday(-40),
    updatedAt: isoDaysFromToday(-40),
    venue: {
      id: `v-${id}`,
      name: venueName,
      city,
      stateRegion: 'CA',
      country: 'US',
      latitude: null,
      longitude: null,
      googlePlaceId: null,
      photoUrl: null,
    },
    showPerformers: [
      {
        showId: id,
        performerId: `p-${id}`,
        characterName: null,
        performer: { id: `p-${id}`, name: headliner, imageUrl: null },
        role: 'headliner',
        sortOrder: 0,
      },
    ],
    ...extra,
  };
}

const SHOWS = [
  show('h1', 'comedy', 'ticketed', daysFromToday(45), 'Jeff Arcuri', 'The Masonic', 'San Francisco'),
  show('u1', 'concert', 'ticketed', daysFromToday(59), 'Wolf Parade', 'The Castro Theatre', 'San Francisco'),
  show('u2', 'concert', 'watching', daysFromToday(77), 'Sylvan Esso', 'Fox Theater', 'Oakland'),
  show('u3', 'theatre', 'ticketed', daysFromToday(96), 'Hamilton', 'Orpheum Theatre', 'San Francisco', {
    productionName: 'Hamilton',
    showPerformers: [],
  }),
  show('p1', 'comedy', 'past', daysFromToday(-44), 'Fred Armisen', 'The Castro Theatre', 'San Francisco'),
  show('p2', 'concert', 'past', daysFromToday(-70), 'The National', 'The Fillmore', 'San Francisco'),
  show('p3', 'festival', 'past', daysFromToday(-120), 'Outside Lands', 'Golden Gate Park', null, {
    productionName: 'Outside Lands',
    showPerformers: [],
  }),
  show('w1', 'concert', 'watching', null, 'Khruangbin', 'Venue to be announced', null),
];

type Stubs = Record<string, unknown>;

const DEFAULT_STUBS: Stubs = {
  'shows.list': SHOWS,
  'preferences.get': { preferences: { compactMode: false }, regions: [] },
  'venues.followed': [],
  'performers.followed': [],
  // The Spotify door in Get started needs the account's Spotify switch.
  'account.access': { gmail: true, spotify: true },
};

async function mockTrpc(page: Page, stubs: Stubs, failing: string[] = []) {
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procs = decodeURIComponent(url.pathname.split('/api/trpc/')[1] ?? '').split(',');
    const input = JSON.parse(url.searchParams.get('input') ?? '{}') as Record<
      string,
      { json?: { showId?: string } } | undefined
    >;
    const list = (stubs['shows.list'] ?? []) as Array<{ id: string }>;
    const dataFor = (proc: string, i: number) => {
      if (proc === 'shows.detail') {
        const id = input[String(i)]?.json?.showId;
        return list.find((r) => r.id === id) ?? null;
      }
      return proc in stubs ? stubs[proc] : [];
    };
    const body = procs.map((proc, i) =>
      failing.includes(proc)
        ? {
            error: {
              json: {
                message: 'Server unavailable',
                code: -32603,
                data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: proc },
              },
            },
          }
        : { result: { data: { json: dataFor(proc, i) } } },
    );
    await route.fulfill({
      status: failing.length ? 207 : 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}

async function seed(page: Page, theme: 'light' | 'dark' = 'light') {
  await page.addInitScript(
    ({ token, userJson, theme: t }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
      window.localStorage.setItem('secureStore::showbook.theme.preference', t);
    },
    { token: SESSION.token, userJson: JSON.stringify(SESSION.user), theme },
  );
}

async function openHome(page: Page, stubs: Stubs = DEFAULT_STUBS, failing: string[] = []) {
  await seed(page);
  await mockTrpc(page, stubs, failing);
  await page.goto('/');
}

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'medium', width: 820, height: 1180 },
  { name: 'tablet', width: 1366, height: 1024 },
] as const;

const sheet = (page: Page) => page.getByTestId('sheet-panel');

async function closeSheet(page: Page) {
  await page.getByRole('button', { name: 'Close sheet' }).click({ position: { x: 5, y: 5 } });
  await expect(sheet(page)).toBeHidden({ timeout: 5_000 });
}

for (const vp of VIEWPORTS) {
  test.describe(`home ${vp.width}x${vp.height}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
    });

    test('every control is reachable', async ({ page }) => {
      await openHome(page);
      await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });

      // Header: brand, stat line, search, Me.
      await expect(page.getByText('showbook', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('4 on deck', { exact: false })).toBeVisible();
      await expect(page.getByTestId('search-button')).toBeVisible();
      await expect(page.getByTestId('me-button')).toBeVisible();

      // Kind chips (the old Filter menu's options).
      for (const k of ['all', 'concert', 'comedy', 'theatre', 'festival']) {
        await expect(page.getByTestId(`home-kind-option-${k}`)).toBeVisible();
      }

      // Get started checklist: follow + region still to do.
      await expect(page.getByTestId('get-started-card')).toBeVisible();
      await expect(page.getByTestId('get-started-progress')).toHaveText('1 of 3');
      await expect(page.getByTestId('get-started-step-follow')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Dismiss get started' })).toBeVisible();

      // Next up ticket: headliner, doors line, countdown stub, More.
      const ticket = page.getByTestId('home-next-up');
      await expect(ticket.getByText('Jeff Arcuri')).toBeVisible();
      await expect(ticket.getByText(/doors 7:00 pm/)).toBeVisible();
      await expect(ticket.getByText('days to go')).toBeVisible();
      await page.getByRole('button', { name: 'More actions for Jeff Arcuri' }).click();
      await expect(sheet(page)).toBeVisible({ timeout: 5_000 });
      await closeSheet(page);

      // Rows: upcoming, recently attended, wishlist, each with More.
      for (const name of ['Wolf Parade', 'Sylvan Esso', 'Hamilton', 'Fred Armisen', 'Khruangbin']) {
        await expect(page.getByRole('button', { name: `More actions for ${name}` })).toBeVisible();
      }
      await page.getByRole('button', { name: 'More actions for Wolf Parade' }).click();
      await expect(sheet(page)).toBeVisible({ timeout: 5_000 });
      await closeSheet(page);

      // Long-press still opens the same sheet.
      const row = page.getByTestId('home-row-p1');
      await row.scrollIntoViewIfNeeded();
      const box = (await row.boundingBox())!;
      await page.mouse.move(box.x + 90, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(700);
      await page.mouse.up();
      await expect(sheet(page)).toBeVisible({ timeout: 5_000 });
      await closeSheet(page);

      // Section links, with their original accessibility labels.
      await expect(page.getByRole('link', { name: 'See all upcoming shows' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'See all past shows' })).toBeVisible();
      await expect(page.getByText('Wishlist', { exact: true })).toBeVisible();
    });

    test('a row opens its show', async ({ page }) => {
      await openHome(page);
      await page.getByTestId('home-row-u1').click({ timeout: 15_000 });
      await expect(page).toHaveURL(/\/show\/u1/, { timeout: 10_000 });
    });

    test('the ticket opens its show', async ({ page }) => {
      await openHome(page);
      await page.getByTestId('home-next-up-open').click({ timeout: 15_000 });
      await expect(page).toHaveURL(/\/show\/h1/, { timeout: 10_000 });
    });

    test('See all upcoming opens Shows', async ({ page }) => {
      await openHome(page);
      await page.getByRole('link', { name: 'See all upcoming shows' }).click({ timeout: 15_000 });
      await expect(page).toHaveURL(/\/shows/);
    });

    test('a kind with no upcoming shows says so', async ({ page }) => {
      await openHome(page);
      await page.getByTestId('home-kind-option-festival').click({ timeout: 15_000 });
      await expect(page.getByText('No upcoming festival shows.')).toBeVisible({ timeout: 5_000 });
      await expect(page.getByText('Outside Lands')).toBeVisible();
      await page.getByTestId('home-kind-option-all').click();
      await expect(page.getByTestId('home-next-up').getByText('Jeff Arcuri')).toBeVisible();
    });

    test('empty logbook shows the Get started hub', async ({ page }) => {
      await openHome(page, { ...DEFAULT_STUBS, 'shows.list': [] });
      await expect(page.getByText(/Build your\s*showbook/i).first()).toBeVisible({ timeout: 15_000 });
      for (const door of ['add', 'discover', 'gmail', 'spotify']) {
        await expect(page.getByTestId(`get-started-door-${door}`)).toBeVisible();
      }
    });

    test('Get started leaves out the Spotify door without the account switch', async ({ page }) => {
      await openHome(page, {
        ...DEFAULT_STUBS,
        'shows.list': [],
        'account.access': { gmail: true, spotify: false },
      });
      await expect(page.getByText(/Build your\s*showbook/i).first()).toBeVisible({ timeout: 15_000 });
      for (const door of ['add', 'discover', 'gmail']) {
        await expect(page.getByTestId(`get-started-door-${door}`)).toBeVisible();
      }
      await expect(page.getByTestId('get-started-door-spotify')).toHaveCount(0);
      await expect(page.getByText(/spotify/i)).toHaveCount(0);
    });

    test('a failed load offers a retry', async ({ page }) => {
      await openHome(page, DEFAULT_STUBS, ['shows.list']);
      await expect(page.getByText("Couldn't load your shows")).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    });
  });
}

type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (page: Page, testId: string): Promise<Box> =>
  (await page.getByTestId(testId).first().boundingBox())!;

test.describe('home layout per width class', () => {
  test('phone: one column', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openHome(page);
    await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });
    const ticket = await boxOf(page, 'home-next-up');
    const upcoming = await boxOf(page, 'home-section-upcoming');
    const recent = await boxOf(page, 'home-section-recent');
    expect(upcoming.y).toBeGreaterThan(ticket.y + ticket.height - 1);
    expect(recent.y).toBeGreaterThan(upcoming.y + upcoming.height - 1);
    expect(Math.abs(upcoming.x - recent.x)).toBeLessThan(2);
  });

  test('phone: header, chips and ticket stay pinned while the lists scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openHome(page);
    await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });
    const before = {
      search: await boxOf(page, 'search-button'),
      chips: await boxOf(page, 'home-kind-chips'),
      ticket: await boxOf(page, 'home-next-up'),
      recent: await boxOf(page, 'home-section-recent'),
    };

    await page.mouse.move(195, 760);
    await page.mouse.wheel(0, 400);
    await expect
      .poll(async () => (await boxOf(page, 'home-section-recent')).y, { timeout: 5_000 })
      .toBeLessThan(before.recent.y - 100);

    for (const [id, was] of [
      ['search-button', before.search],
      ['home-kind-chips', before.chips],
      ['home-next-up', before.ticket],
    ] as const) {
      const now = await boxOf(page, id);
      expect(Math.abs(now.y - was.y), `${id} moved`).toBeLessThan(2);
    }
  });

  test('tablet: nothing is pinned, the header scrolls away', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 700 });
    await openHome(page);
    await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });
    const before = await boxOf(page, 'home-section-recent');
    await page.mouse.move(900, 500);
    await page.mouse.wheel(0, 400);
    await expect
      .poll(async () => (await boxOf(page, 'home-section-recent')).y, { timeout: 5_000 })
      .toBeLessThan(before.y - 50);
    expect((await boxOf(page, 'search-button')).y).toBeLessThan(0);
  });

  test('medium: ticket full width, lists two up, capped at 720', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await openHome(page);
    await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });
    const column = await boxOf(page, 'content-column');
    expect(column.width).toBeLessThanOrEqual(721);
    const ticket = await boxOf(page, 'home-next-up');
    const upcoming = await boxOf(page, 'home-section-upcoming');
    const recent = await boxOf(page, 'home-section-recent');
    expect(upcoming.y).toBeGreaterThan(ticket.y + ticket.height - 1);
    expect(Math.abs(upcoming.y - recent.y)).toBeLessThan(2);
    expect(recent.x).toBeGreaterThan(upcoming.x + upcoming.width - 1);
  });

  test('tablet: ticket beside the lists', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 1024 });
    await openHome(page);
    await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });
    const ticket = await boxOf(page, 'home-next-up');
    const upcoming = await boxOf(page, 'home-section-upcoming');
    const recent = await boxOf(page, 'home-section-recent');
    expect(upcoming.x).toBeGreaterThan(ticket.x + ticket.width - 1);
    expect(recent.y).toBeGreaterThan(upcoming.y + upcoming.height - 1);
    expect(upcoming.y).toBeLessThan(ticket.y + ticket.height);
  });

  // Rotating an iPad crosses the 900pt switch (split <-> two up). The open
  // sheet and the kind filter live above the layout switch, so they survive.
  test('rotation across 900pt keeps the open sheet and the filter', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 });
    await openHome(page);
    await page.getByTestId('home-kind-option-comedy').click({ timeout: 15_000 });
    await expect(page.getByText('Wolf Parade')).toHaveCount(0);
    await page.getByRole('button', { name: 'More actions for Fred Armisen' }).click();
    await expect(sheet(page)).toBeVisible({ timeout: 5_000 });

    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(page.getByTestId('content-column')).toBeVisible();
    await expect(sheet(page)).toBeVisible();
    await closeSheet(page);
    await expect(page.getByText('Fred Armisen')).toBeVisible();
    await expect(page.getByText('Wolf Parade')).toHaveCount(0);

    await page.getByRole('button', { name: 'More actions for Fred Armisen' }).click();
    await expect(sheet(page)).toBeVisible({ timeout: 5_000 });
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(page.getByTestId('content-column')).toHaveCount(0);
    await expect(sheet(page)).toBeVisible();
    await closeSheet(page);
    await expect(page.getByText('Wolf Parade')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------
// Screenshots for the PR (HOME_SHOTS_DIR only). Selector-light on purpose so
// the same spec captures the screen before and after the rebuild.
// ---------------------------------------------------------------------------

const SHOTS_DIR = process.env.HOME_SHOTS_DIR;
const SHOT_VIEWPORTS = [
  { name: '390', width: 390, height: 844 },
  { name: '820', width: 820, height: 1180 },
  { name: '1366', width: 1366, height: 1024 },
] as const;

test.describe('home screenshots', () => {
  test.skip(!SHOTS_DIR, 'set HOME_SHOTS_DIR to capture');
  for (const theme of ['light', 'dark'] as const) {
    for (const vp of SHOT_VIEWPORTS) {
      test(`capture ${theme} ${vp.name}`, async ({ page }) => {
        mkdirSync(SHOTS_DIR!, { recursive: true });
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await seed(page, theme);
        await mockTrpc(page, DEFAULT_STUBS);
        await page.goto('/');
        await expect(page.getByText(/recently attended/i).first()).toBeVisible({ timeout: 15_000 });
        await page.waitForTimeout(800);
        await page.screenshot({ path: join(SHOTS_DIR!, `home-${theme}-${vp.name}.png`), fullPage: true });
      });

      test(`capture hub ${theme} ${vp.name}`, async ({ page }) => {
        mkdirSync(SHOTS_DIR!, { recursive: true });
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await seed(page, theme);
        await mockTrpc(page, { ...DEFAULT_STUBS, 'shows.list': [] });
        await page.goto('/');
        await expect(page.getByText(/Build your\s*showbook/i).first()).toBeVisible({ timeout: 15_000 });
        await page.waitForTimeout(800);
        await page.screenshot({ path: join(SHOTS_DIR!, `hub-${theme}-${vp.name}.png`), fullPage: true });
      });
    }
  }
});
