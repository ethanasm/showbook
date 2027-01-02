/**
 * Home on the Expo Web bundle, tRPC mocked: what it shows and where each
 * part leads at phone and iPad sizes, the night of a show, the first visit,
 * and a failed load.
 *
 * Set HOME_SHOTS_DIR to also write light and dark screenshots of the
 * populated screen and the first visit at each viewport (used for PR before/after).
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
  show('p2', 'concert', 'past', daysFromToday(-70), 'The National', 'The Fillmore', 'San Francisco', { attendance: 'missed' }),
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

const sheetFromLongPress = async (page: Page, testId: string) => {
  const target = page.getByTestId(testId);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + 90, box.y + 30);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await expect(sheet(page)).toBeVisible({ timeout: 5_000 });
};

for (const vp of VIEWPORTS) {
  test.describe(`home ${vp.width}x${vp.height}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
    });

    test('shows the next show, the lists and the setup steps', async ({ page }) => {
      await openHome(page);
      await expect(page.getByTestId('home-heading')).toHaveText('Next up', { timeout: 15_000 });
      await expect(page.getByTestId('search-button')).toBeVisible();
      await expect(page.getByTestId('me-button')).toBeVisible();

      const ticket = page.getByTestId('home-next-up');
      await expect(ticket).toContainText('Jeff Arcuri');
      await expect(ticket).toContainText('45 days to go');
      // No start time is known, so none is shown.
      await expect(ticket).not.toContainText(/\d (AM|PM)/);

      for (const [section, names] of [
        ['upcoming', ['Wolf Parade', 'Sylvan Esso', 'Hamilton']],
        ['recent', ['Fred Armisen', 'The National', 'Outside Lands']],
        ['undated', ['Khruangbin']],
      ] as const) {
        const list = page.getByTestId(`home-section-${section}`);
        const rows = list.getByTestId(/^home-row-/);
        await expect(rows).toHaveCount(names.length);
        for (const [n, name] of names.entries()) {
          await expect(rows.nth(n)).toContainText(name);
          expect((await rows.nth(n).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
      }

      // A narrow row has no room for every status, but always says this one.
      await expect(page.getByTestId('home-row-p2')).toContainText('Missed');
      await expect(page.getByTestId('home-row-p2')).toHaveAccessibleName(/Missed/);

      await expect(page.getByTestId('get-started-progress')).toHaveText('1 of 3');
      await page.getByRole('button', { name: 'Dismiss get started' }).click();
      await expect(page.getByTestId('get-started-card')).toHaveCount(0);
    });

    test('a show on another stage is named by the stage', async ({ page }) => {
      const place = { name: 'Creativity Theater', address: '221 4th Street' };
      await openHome(page, { ...DEFAULT_STUBS, 'shows.list': SHOWS.map((s) => ({ ...s, place })) });
      await expect(page.getByTestId('home-next-up')).toContainText('Creativity Theater', { timeout: 15_000 });
      await expect(page.getByTestId('home-row-p1')).toContainText('Creativity Theater');
    });

    test('a long press on a row or the ticket opens its actions', async ({ page }) => {
      await openHome(page);
      await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });
      await sheetFromLongPress(page, 'home-row-p1');
      await expect(sheet(page)).toContainText('Fred Armisen');
      await closeSheet(page);
      await sheetFromLongPress(page, 'home-next-up');
      await expect(sheet(page)).toContainText('Jeff Arcuri');
      expect(new URL(page.url()).pathname).toBe('/');
    });

    test('the links go where they say', async ({ page }) => {
      await openHome(page);
      for (const [press, url] of [
        [() => page.getByTestId('home-row-u1').click({ timeout: 15_000 }), /\/show\/u1/],
        [() => page.getByTestId('home-show-details').click(), /\/show\/h1/],
        [() => page.getByTestId('home-all-shows').click(), /\/shows/],
        [() => page.getByText('See all', { exact: true }).first().click(), /\/shows\?bucket=upcoming/],
      ] as const) {
        await press();
        await expect(page).toHaveURL(url, { timeout: 10_000 });
        await page.goto('/');
        await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });
      }
    });

    test('with nothing saved it offers adding a show, then looking around', async ({ page }) => {
      await openHome(page, { ...DEFAULT_STUBS, 'shows.list': [] });
      const first = page.getByTestId('home-first-visit');
      await expect(first).toContainText('Remember every show', { timeout: 15_000 });
      await expect(page.getByTestId('home-first-explore')).toBeVisible();
      await page.getByTestId('home-first-add').click();
      await expect(page).toHaveURL(/\/add/, { timeout: 10_000 });
    });

    test('a failed load offers a retry that works', async ({ page }) => {
      await openHome(page, DEFAULT_STUBS, ['shows.list']);
      await expect(page.getByText("Couldn't load your shows")).toBeVisible({ timeout: 20_000 });
      await page.unroute('**/api/trpc/**');
      await mockTrpc(page, DEFAULT_STUBS);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });
    });
  });
}

test.describe("home on a show's day", () => {
  /** 6 PM in San Francisco, half an hour before doors. */
  const NOW = new Date('2027-06-13T01:00:00Z');
  const night = show('n1', 'concert', 'ticketed', '2027-06-12', 'Golden Hour', 'Greek Theatre', 'Berkeley', {
    ticketUrl: 'https://tickets.example/n1',
    seat: 'Sec C · Row 9 · 14',
    clock: {
      zone: 'PT', start: '19:00', doors: '18:30', ends: '22:00',
      dayStartsAt: '2027-06-12T07:00:00Z', doorsAt: '2027-06-13T01:30:00Z', startsAt: '2027-06-13T02:00:00Z',
      endsAt: '2027-06-13T05:00:00Z', overAt: '2027-06-13T11:00:00Z',
    },
  });
  const stubs = { ...DEFAULT_STUBS, 'shows.list': [night] };

  test('counts down to doors, opens the tickets and links the evening', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(NOW);
    await openHome(page, stubs);
    await expect(page.getByTestId('home-heading')).toHaveText('Tonight', { timeout: 15_000 });
    await expect(page.getByTestId('home-next-up')).toContainText('30m');
    await expect(page.getByTestId('home-next-up')).toContainText('Until doors');
    await expect(page.getByTestId('home-open-tickets')).toBeVisible();
    await page.getByTestId('home-evening').click();
    await expect(page).toHaveURL(/\/show\/n1/, { timeout: 10_000 });
  });

  test('says when it is over', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(new Date('2027-06-13T05:30:00Z'));
    await openHome(page, stubs);
    await expect(page.getByTestId('home-heading')).toHaveText('After the show', { timeout: 15_000 });
    await expect(page.getByTestId('home-show-details')).toBeVisible();
    await expect(page.getByTestId('home-evening')).toHaveCount(0);
  });
});

type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (page: Page, testId: string): Promise<Box> =>
  (await page.getByTestId(testId).first().boundingBox())!;

test.describe('home layout per width class', () => {
  const places = async (page: Page, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await openHome(page);
    await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });
    return {
      ticket: await boxOf(page, 'home-next-up'),
      upcoming: await boxOf(page, 'home-section-upcoming'),
      recent: await boxOf(page, 'home-section-recent'),
    };
  };

  for (const [name, width, height] of [['phone', 390, 844], ['iPad upright', 820, 1180]] as const) {
    test(`${name}: one column`, async ({ page }) => {
      const { ticket, upcoming, recent } = await places(page, width, height);
      expect(upcoming.y).toBeGreaterThan(ticket.y + ticket.height - 1);
      expect(recent.y).toBeGreaterThan(upcoming.y + upcoming.height - 1);
      expect(Math.abs(upcoming.x - recent.x)).toBeLessThan(2);
    });
  }

  test('phone: three upcoming rows clear the tab bar', async ({ page }) => {
    await places(page, 390, 844);
    const last = await boxOf(page, 'home-row-u3');
    const bar = (await page.getByRole('tab', { name: 'Home' }).boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(bar.y);
  });

  test('iPad sideways: the lists side by side under the ticket', async ({ page }) => {
    const { ticket, upcoming, recent } = await places(page, 1194, 834);
    expect(upcoming.y).toBeGreaterThan(ticket.y + ticket.height - 1);
    expect(Math.abs(upcoming.y - recent.y)).toBeLessThan(2);
    expect(recent.x).toBeGreaterThan(upcoming.x + upcoming.width - 1);
  });

  // Turning an iPad crosses the 900pt switch. The open sheet lives above it.
  test('turning an iPad keeps the open sheet', async ({ page }) => {
    await places(page, 1180, 820);
    await sheetFromLongPress(page, 'home-row-p1');
    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(sheet(page)).toBeVisible();
    await closeSheet(page);
    await expect(page.getByTestId('home-row-p1')).toBeVisible();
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
        await expect(page.getByText(/^Recently/).first()).toBeVisible({ timeout: 15_000 });
        await page.waitForTimeout(800);
        await page.screenshot({ path: join(SHOTS_DIR!, `home-${theme}-${vp.name}.png`), fullPage: true });
      });

      test(`capture first visit ${theme} ${vp.name}`, async ({ page }) => {
        mkdirSync(SHOTS_DIR!, { recursive: true });
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await seed(page, theme);
        await mockTrpc(page, { ...DEFAULT_STUBS, 'shows.list': [] });
        await page.goto('/');
        await expect(page.getByTestId('home-first-visit')).toBeVisible({ timeout: 15_000 });
        await page.waitForTimeout(800);
        await page.screenshot({ path: join(SHOTS_DIR!, `first-${theme}-${vp.name}.png`), fullPage: true });
      });
    }
  }
});
