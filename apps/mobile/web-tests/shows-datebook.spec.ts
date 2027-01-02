import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { daysFromToday } from './fixture-dates';
import { scrollFailures } from './helpers/size-class';

// Task 4.2: the Datebook Shows tab (timeline, action sheet, mark ticketed,
// calendar, stats) at the three width classes. One check per control the
// screen had before the rebuild, at 390×844 (phone), 820×1180 (medium,
// iPad portrait) and 1366×1024 (tablet, iPad landscape), plus the states
// the mockups skip (loading-free empty, kind-filtered empty, no search
// matches, error).
//
// Set SHOTS_DIR (and optionally SHOTS_PHASE=before|after) to also write
// screenshots of every mode in light and dark; the capture cases are
// skipped otherwise.

const SESSION = {
  token: 'shows-datebook-token',
  user: {
    id: 'shows-datebook-user',
    email: 'shows@showbook.dev',
    name: 'Shows Tester',
    image: null,
  },
};

function venue(id: string, name: string, city: string) {
  return {
    id,
    name,
    city,
    stateRegion: 'CA',
    country: 'US',
    latitude: 37.78,
    longitude: -122.41,
    googlePlaceId: null,
    photoUrl: null,
  };
}

const MASONIC = venue('v-masonic', 'The Masonic', 'San Francisco');
const CASTRO = venue('v-castro', 'The Castro Theatre', 'San Francisco');
const FOX = venue('v-fox', 'Fox Theater', 'Oakland');
const GGP = venue('v-ggp', 'Golden Gate Park', 'San Francisco');
const ORPHEUM = venue('v-orpheum', 'Orpheum Theatre', 'San Francisco');
// Review Focus #3: a venue with no city.
const NOWHERE = venue('v-nowhere', 'Venue to be announced', '');

interface ShowSpec {
  id: string;
  kind: 'concert' | 'comedy' | 'theatre' | 'festival' | 'film';
  state: 'past' | 'ticketed' | 'watching';
  date: string | null;
  endDate?: string | null;
  headliner: string;
  venue: ReturnType<typeof venue>;
  productionName?: string | null;
  pricePaid?: string | null;
  ticketUrl?: string | null;
}

function show(s: ShowSpec) {
  // One performer per name, so a repeat headliner counts as a repeat.
  const performerId = `p-${s.headliner.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return {
    id: s.id,
    userId: SESSION.user.id,
    kind: s.kind,
    state: s.state,
    date: s.date,
    endDate: s.endDate ?? null,
    seat: s.state === 'past' ? 'GA' : null,
    pricePaid: s.pricePaid ?? null,
    ticketCount: 1,
    productionName: s.productionName ?? null,
    coverImageUrl: null,
    tourName: null,
    notes: null,
    rating: null,
    source: 'manual',
    ticketmasterId: null,
    ticketUrl: s.ticketUrl ?? null,
    ticketStatus: null,
    createdAt: '2026-01-01T18:00:00.000Z',
    updatedAt: '2026-01-02T18:00:00.000Z',
    venue: s.venue,
    showPerformers: [
      {
        showId: s.id,
        performerId,
        role: 'headliner',
        sortOrder: 0,
        characterName: null,
        performer: { id: performerId, name: s.headliner, imageUrl: null },
      },
    ],
    setlists: null,
  };
}

const LONG_HEADLINER = 'The Extraordinarily Long Named Ensemble And Their Orchestra';

const UPCOMING = [
  show({ id: 's-arcuri', kind: 'comedy', state: 'ticketed', date: daysFromToday(9), headliner: 'Jeff Arcuri', venue: MASONIC, ticketUrl: 'https://www.ticketmaster.com/event/sb-arcuri' }),
  show({ id: 's-wolf', kind: 'concert', state: 'ticketed', date: daysFromToday(38), headliner: 'Wolf Parade', venue: CASTRO }),
  show({ id: 's-sylvan', kind: 'concert', state: 'watching', date: daysFromToday(44), headliner: 'Sylvan Esso', venue: FOX, ticketUrl: 'https://www.ticketmaster.com/event/sb-sylvan' }),
  show({ id: 's-long', kind: 'concert', state: 'watching', date: daysFromToday(70), headliner: LONG_HEADLINER, venue: ORPHEUM }),
  show({ id: 's-khruangbin', kind: 'concert', state: 'watching', date: null, headliner: 'Khruangbin', venue: NOWHERE }),
];

const PAST = [
  show({ id: 's-armisen', kind: 'comedy', state: 'past', date: daysFromToday(-42), headliner: 'Fred Armisen', venue: CASTRO, pricePaid: '48' }),
  show({ id: 's-passion', kind: 'concert', state: 'past', date: daysFromToday(-117), headliner: 'Passion Pit', venue: FOX, pricePaid: '65' }),
  show({ id: 's-outside', kind: 'festival', state: 'past', date: daysFromToday(-126), endDate: daysFromToday(-124), headliner: 'Outside Lands', productionName: 'Outside Lands', venue: GGP, pricePaid: '420' }),
  show({ id: 's-hairspray', kind: 'theatre', state: 'past', date: daysFromToday(-138), headliner: 'Hairspray', productionName: 'Hairspray', venue: ORPHEUM, pricePaid: '95' }),
  show({ id: 's-beauty', kind: 'theatre', state: 'past', date: daysFromToday(-140), headliner: 'Beauty And The Beast', productionName: 'Beauty And The Beast', venue: ORPHEUM, pricePaid: '110' }),
  show({ id: 's-wolf-old', kind: 'concert', state: 'past', date: daysFromToday(-400), headliner: 'Wolf Parade', venue: FOX, pricePaid: '40' }),
  show({ id: 's-nate', kind: 'comedy', state: 'past', date: daysFromToday(-430), headliner: 'Nate Bargatze', venue: MASONIC, pricePaid: '70' }),
  show({ id: 's-nate-2', kind: 'comedy', state: 'past', date: daysFromToday(-800), headliner: 'Nate Bargatze', venue: CASTRO, pricePaid: '60' }),
];

const ALL_SHOWS = [...UPCOMING, ...PAST];

const BASE_STUBS: Record<string, unknown> = {
  'shows.list': ALL_SHOWS,
  'shows.detail': ALL_SHOWS[0],
  'shows.songBadges': { byPerformerId: {} },
  'setlistIntel.trackPreviewsForShow': { previews: {} },
  'media.listForShow': [],
  'shows.listForMap': [],
  'discover.watchedAnnouncementIds': [],
  'discover.savedShows': [],
};

async function seed(
  page: Page,
  overrides: Record<string, unknown> = {},
  opts: { failShowsList?: boolean } = {},
): Promise<string[]> {
  const stubs = { ...BASE_STUBS, ...overrides };
  const calls: string[] = [];
  await page.addInitScript(
    ({ token, userJson }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
      // The swipe hint pulses the calendar; keep screenshots still.
      window.localStorage.setItem('secureStore::showbook.hint.calendar-swipe', '1');
    },
    { token: SESSION.token, userJson: JSON.stringify(SESSION.user) },
  );
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedurePath = url.pathname.split('/api/trpc/')[1] ?? '';
    const baseProcedure = procedurePath.split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];
    calls.push(...procedures);
    if (opts.failShowsList && procedures.includes('shows.list')) {
      const err = {
        error: {
          json: {
            message: 'Server is down',
            code: -32603,
            data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 },
          },
        },
      };
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify(isBatch ? procedures.map(() => err) : err),
      });
      return;
    }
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
  return calls;
}

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).first();

async function openShows(page: Page, bucket?: 'upcoming' | 'past'): Promise<void> {
  await page.goto(bucket ? `/shows?bucket=${bucket}` : '/shows');
  await expect(button(page, 'Upcoming')).toBeVisible({ timeout: 15_000 });
}

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const doc = document.scrollingElement ?? document.documentElement;
    return doc.scrollWidth - window.innerWidth;
  });
  expect(overflow, 'no horizontal page scroll').toBeLessThanOrEqual(1);
}

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'medium', width: 820, height: 1180 },
  { name: 'tablet', width: 1366, height: 1024 },
] as const;

for (const vp of VIEWPORTS) {
  test.describe(`Shows controls: ${vp.name} (${vp.width}×${vp.height})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('header: title, summary, kind filter, search, Me', async ({ page }) => {
      await seed(page);
      await openShows(page, 'upcoming');
      await expect(page.getByText('Shows', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('5 upcoming: 2 with tickets, 3 watching')).toBeVisible();
      await expect(page.getByTestId('shows-filter-button')).toBeVisible();
      await expect(page.getByTestId('search-button')).toBeVisible();
      await expect(page.getByTestId('me-button')).toBeVisible();
      await button(page, 'Past').click();
      await expect(page.getByText(/^8 shows since \d{4}$/)).toBeVisible();
      await noHorizontalScroll(page);
    });

    test('timeline: month headings, TBD group, status lines, search', async ({ page }) => {
      await seed(page);
      await openShows(page, 'upcoming');
      await expect(page.getByTestId('show-card-row-0')).toBeVisible();
      await expect(page.getByText('No date yet', { exact: true })).toBeVisible();
      await expect(page.getByText(LONG_HEADLINER).first()).toBeVisible();
      await expect(page.getByText('Have tickets', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('in 9 days').first()).toBeVisible();
      // The first row is the soonest show.
      await expect(page.getByTestId('show-card-row-0')).toContainText('Jeff Arcuri');

      const search = page.getByTestId('shows-search-input');
      await expect(search).toBeVisible();
      await search.fill('sylvan');
      await expect(page.getByText('Sylvan Esso').first()).toBeVisible();
      await expect(page.getByText('Wolf Parade')).toHaveCount(0);
      await search.fill('zzz');
      await expect(page.getByText('No matches')).toBeVisible();
      await button(page, 'Clear search').click();
      await expect(page.getByText('Wolf Parade').first()).toBeVisible();

      await button(page, 'Past').click();
      await expect(page.getByText('Attended', { exact: true }).first()).toBeVisible();
      await expect(page.getByTestId('show-card-row-0')).toContainText('Fred Armisen');
      await noHorizontalScroll(page);
    });

    test('rows: More opens the action sheet; long-press opens the same sheet', async ({ page }) => {
      await seed(page);
      await openShows(page, 'upcoming');
      await button(page, 'More actions for Sylvan Esso').click();
      const sheet = page.getByTestId('show-action-sheet-body');
      await expect(sheet).toBeVisible();
      for (const label of ['Edit show', 'Edit setlist', 'I have tickets', 'Delete show']) {
        await expect(sheet.getByRole('button', { name: label, exact: true })).toBeVisible();
      }
      await expect(
        sheet.getByRole('button', { name: 'Get tickets on Ticketmaster', exact: true }),
      ).toBeVisible();
      // The header names the show.
      await expect(page.getByTestId('show-action-sheet-title')).toHaveText('Sylvan Esso');
      await button(page, 'Close').click();
      await expect(sheet).toHaveCount(0);

      // Long-press on the row body (not the More button).
      const row = page.getByTestId('show-card-row-0');
      const box = (await row.boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(700);
      await page.mouse.up();
      await expect(page.getByTestId('show-action-sheet-title')).toHaveText('Jeff Arcuri');
      // Not before the day of the show.
      await expect(sheet.getByRole('button', { name: 'I went', exact: true })).toHaveCount(0);
    });

    test('mark ticketed sheet opens from "I have tickets"', async ({ page }) => {
      await seed(page);
      await openShows(page, 'upcoming');
      await button(page, 'More actions for Sylvan Esso').click();
      await page.getByTestId('action-mark-ticketed').click();
      await expect(page.getByTestId('mark-ticketed-seat-input')).toBeVisible();
      await expect(page.getByTestId('mark-ticketed-price-input')).toBeVisible();
      await expect(page.getByTestId('mark-ticketed-count-input')).toBeVisible();
      await expect(page.getByTestId('mark-ticketed-confirm')).toBeVisible();
      await button(page, 'Cancel').click();
      await expect(page.getByTestId('mark-ticketed-seat-input')).toHaveCount(0);
    });

    test('calendar: month and year views, prev / today / next, day selection', async ({ page }) => {
      await seed(page);
      await openShows(page, 'upcoming');
      await button(page, 'Calendar').click();
      await expect(button(page, 'Month')).toBeVisible();
      await expect(button(page, 'Next month')).toBeVisible();
      await expect(button(page, 'Today')).toBeVisible();
      await expect(button(page, 'Previous month')).toBeVisible();

      // This month holds Jeff Arcuri (9 days out) unless that falls next month.
      const arcuri = new Date();
      arcuri.setDate(arcuri.getDate() + 9);
      if (arcuri.getMonth() !== new Date().getMonth()) await button(page, 'Next month').click();
      await expect(page.getByText('Jeff Arcuri').first()).toBeVisible();
      const iso = daysFromToday(9);
      await page.getByRole('button', { name: new RegExp(`^${iso}`) }).first().click();
      await expect(page.getByTestId('calendar-day-heading')).toBeVisible();
      await expect(page.getByText('Jeff Arcuri').first()).toBeVisible();

      await button(page, 'Today').click();
      await button(page, 'Year').click();
      await expect(button(page, 'Next year')).toBeVisible();
      await expect(page.getByRole('button', { name: /^[A-Z][a-z]{2} \d{4}, \d+ shows?$/ }).first()).toBeVisible();
      await noHorizontalScroll(page);
    });

    test('stats: tiles, by kind, year chips, ranked links', async ({ page }) => {
      await seed(page);
      await openShows(page, 'past');
      await button(page, 'Stats').click();
      for (const label of ['Shows', 'Spent', 'Venues', 'Artists']) {
        await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
      }
      await expect(page.getByText('By kind', { exact: true })).toBeVisible();
      await expect(page.getByText('Shows by month', { exact: true })).toBeVisible();
      await expect(page.getByText('Most seen', { exact: true })).toBeVisible();
      await expect(page.getByText('Most frequented', { exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Open Nate Bargatze' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Open The Castro Theatre' })).toBeVisible();
      await expect(page.getByTestId('stats-year-chip-all')).toBeVisible();
      // Stats is past-only.
      await button(page, 'Upcoming').click();
      await expect(button(page, 'Stats')).toHaveCount(0);
      await noHorizontalScroll(page);
    });

    test('empty, filtered and error states', async ({ page }) => {
      await seed(page, { 'shows.list': PAST.filter((s) => s.kind !== 'festival') });
      await openShows(page, 'upcoming');
      await expect(page.getByText('Nothing upcoming')).toBeVisible();
      await expect(button(page, 'Add a show')).toBeVisible();
      await expect(button(page, 'Find in Discover')).toBeVisible();

      await button(page, 'Past').click();
      await page.getByTestId('shows-filter-button').click();
      await page.getByTestId('shows-kind-option-festival').click();
      await expect(page.getByText('No festival shows logged')).toBeVisible();
      await button(page, 'Clear filter').click();
      await expect(page.getByTestId('show-card-row-0')).toBeVisible();
      await noHorizontalScroll(page);
    });

    test('error state offers a retry', async ({ page }) => {
      await seed(page, {}, { failShowsList: true });
      await page.goto('/shows');
      await expect(page.getByText("Couldn't load shows")).toBeVisible({ timeout: 15_000 });
      await expect(button(page, 'Try again')).toBeVisible();
    });
  });
}

test.describe('Shows layout per class', () => {
  test('medium: the list column is capped at 720 and centred', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await seed(page);
    await openShows(page, 'upcoming');
    const row = (await page.getByTestId('show-card-row-0').boundingBox())!;
    expect(row.width).toBeLessThanOrEqual(720);
    expect(Math.abs(row.x + row.width / 2 - 410)).toBeLessThan(2);
  });

  test('medium: calendar and stats sit in a 640 column, centred', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await seed(page);
    await openShows(page, 'past');
    await button(page, 'Calendar').click();
    await expect(page.getByTestId('calendar-grid')).toBeVisible();
    const columnsAre640 = async (): Promise<void> => {
      const boxes = await page.getByTestId('content-column').evaluateAll((els) =>
        els.map((e) => {
          const r = e.getBoundingClientRect();
          return { x: r.x, width: r.width };
        }),
      );
      expect(boxes.length).toBeGreaterThan(0);
      for (const box of boxes) {
        expect(Math.abs(box.width - 640)).toBeLessThan(2);
        expect(Math.abs(box.x + box.width / 2 - 410)).toBeLessThan(2);
      }
    };
    await columnsAre640();
    const grid = (await page.getByTestId('calendar-grid').boundingBox())!;
    expect(grid.width).toBeLessThanOrEqual(640);
    expect(Math.abs(grid.x + grid.width / 2 - 410)).toBeLessThan(2);
    await button(page, 'Stats').click();
    await expect(page.getByTestId('stats-card-by-kind')).toBeVisible();
    await columnsAre640();
    const card = (await page.getByTestId('stats-card-by-kind').boundingBox())!;
    expect(card.width).toBeLessThanOrEqual(640);
    expect(Math.abs(card.x + card.width / 2 - 410)).toBeLessThan(2);
  });

  test('rotation across 900pt keeps the calendar view and the stats year', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await seed(page);
    await openShows(page, 'past');
    await button(page, 'Calendar').click();
    await button(page, 'Year').click();
    await expect(button(page, 'Next year')).toBeVisible();
    await page.setViewportSize({ width: 1180, height: 820 });
    // Still the year view after the pane re-parents into the split.
    await expect(button(page, 'Next year')).toBeVisible();
    await page.setViewportSize({ width: 820, height: 1180 });

    await button(page, 'Stats').click();
    const chip = page.locator('[data-testid^="stats-year-chip-"]').filter({ hasText: /^\d{4}/ }).first();
    const year = (await chip.innerText()).slice(0, 4);
    await chip.click();
    await expect(page.getByText(`in ${year}`, { exact: true }).first()).toBeVisible();
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(page.getByText(`in ${year}`, { exact: true }).first()).toBeVisible();
  });

  test('a day picked in one bucket is cleared on the way to the other', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seed(page);
    await openShows(page, 'upcoming');
    await button(page, 'Calendar').click();
    const arcuri = new Date();
    arcuri.setDate(arcuri.getDate() + 9);
    if (arcuri.getMonth() !== new Date().getMonth()) await button(page, 'Next month').click();
    await page.getByRole('button', { name: new RegExp(`^${daysFromToday(9)}`) }).first().click();
    await expect(page.getByTestId('calendar-day-heading')).not.toHaveText(/^This month/);

    // Off the calendar, over to Past, back to the calendar: the Upcoming
    // day must not filter Past's list down to nothing.
    await button(page, 'Timeline').click();
    await button(page, 'Past').click();
    await button(page, 'Calendar').click();
    await expect(page.getByTestId('calendar-day-heading')).toHaveText(/^This month/);
    await expect(page.getByText('No shows on this day.')).toHaveCount(0);
  });

  test('tablet: timeline keeps the list / detail split; a row selects in place', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 1024 });
    await seed(page);
    await openShows(page, 'upcoming');
    await expect(page.getByText('Select a show')).toBeVisible();
    await page.getByTestId('show-card-row-0').click();
    await expect(page.getByTestId('show-detail-tabs-root')).toBeVisible({ timeout: 10_000 });
    await expect(page).not.toHaveURL(/\/show\//);
  });

  test('tablet: calendar stays in the sidebar; a day row selects in place', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 1024 });
    await seed(page);
    await openShows(page, 'upcoming');
    await button(page, 'Calendar').click();
    await expect(page.getByTestId('calendar-day-list')).toBeVisible();
    await expect(page.getByText('Select a show')).toBeVisible();
    const grid = (await page.getByTestId('calendar-grid').boundingBox())!;
    expect(grid.x + grid.width).toBeLessThanOrEqual(1366 * 0.5);
    const arcuri = new Date();
    arcuri.setDate(arcuri.getDate() + 9);
    if (arcuri.getMonth() !== new Date().getMonth()) await button(page, 'Next month').click();
    await page.getByTestId('calendar-day-list').getByText('Jeff Arcuri').first().click();
    await expect(page.getByTestId('show-detail-tabs-root')).toBeVisible({ timeout: 10_000 });
    await expect(page).not.toHaveURL(/\/show\//);
  });

  test('tablet: stats stays in the sidebar, cards stacked', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 1024 });
    await seed(page);
    await openShows(page, 'past');
    await button(page, 'Stats').click();
    await expect(page.getByRole('link', { name: 'Open Nate Bargatze' })).toBeVisible();
    await expect(page.getByText('Select a show')).toBeVisible();
    const seen = (await page.getByTestId('stats-card-most-seen').boundingBox())!;
    const venues = (await page.getByTestId('stats-card-most-frequented').boundingBox())!;
    expect(venues.y).toBeGreaterThan(seen.y + seen.height - 1);
  });

  // Each scroller stays full width (its content is capped, not the
  // scroller), so it has a bounded height and scrolls, and on medium the
  // side margins scroll with it.
  for (const vp of [
    { name: 'medium', width: 820, height: 640 },
    { name: 'tablet', width: 1180, height: 640 },
  ]) {
    test(`${vp.name}: timeline, calendar and stats scroll`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await seed(page);
      await openShows(page, 'past');
      const scrolls = async (inner: string): Promise<void> => {
        const target = page.getByText(inner).first();
        await expect(target).toBeVisible();
        expect(await scrollFailures(target), inner).toEqual([]);
        if (vp.name !== 'medium') return;
        const scrollerWidth = await target.evaluate((el) => {
          let sc: HTMLElement | null = el.parentElement;
          while (sc && !['auto', 'scroll'].includes(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
          return sc ? sc.getBoundingClientRect().width : 0;
        });
        expect(scrollerWidth, `${inner}: the scroller spans the window`).toBeGreaterThan(vp.width - 2);
      };
      await scrolls('Fred Armisen');
      await button(page, 'Calendar').click();
      await scrolls('Month');
      await button(page, 'Stats').click();
      await scrolls('Most frequented');
    });
  }

  test('a sheet open at medium survives crossing into the tablet split', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await seed(page);
    await openShows(page, 'upcoming');
    await button(page, 'More actions for Jeff Arcuri').click();
    await expect(page.getByTestId('show-action-sheet-title')).toBeVisible();
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(page.getByText('Select a show')).toBeVisible();
    await expect(page.getByTestId('show-action-sheet-title')).toHaveText(/Jeff Arcuri/);
  });
});

// ---------------------------------------------------------------------------
// Screenshot capture (opt-in via SHOTS_DIR)
// ---------------------------------------------------------------------------

const SHOTS_DIR = process.env.SHOTS_DIR;
const SHOTS_PHASE = process.env.SHOTS_PHASE ?? 'after';

const CAPTURE_VIEWPORTS = [
  { name: '390', width: 390, height: 844 },
  { name: '820', width: 820, height: 1180 },
  { name: '1366', width: 1366, height: 1024 },
] as const;

for (const scheme of ['light', 'dark'] as const) {
  for (const vp of CAPTURE_VIEWPORTS) {
    test.describe(`capture ${scheme} ${vp.name}`, () => {
      test.skip(!SHOTS_DIR, 'set SHOTS_DIR to capture screenshots');
      test.use({ viewport: { width: vp.width, height: vp.height }, colorScheme: scheme });

      const shot = async (page: Page, name: string) => {
        mkdirSync(SHOTS_DIR!, { recursive: true });
        await page.waitForTimeout(500);
        await page.screenshot({
          path: join(SHOTS_DIR!, `${SHOTS_PHASE}-${scheme}-${vp.name}-${name}.png`),
        });
      };

      test('timeline, calendar, stats, sheet, empty', async ({ page }) => {
        await seed(page);
        await openShows(page, 'upcoming');
        await expect(page.getByText('Jeff Arcuri').first()).toBeVisible();
        await shot(page, '1-upcoming');

        await button(page, 'More actions for Wolf Parade').click();
        await expect(page.getByTestId('show-action-sheet-body')).toBeVisible();
        await page.waitForTimeout(400);
        await shot(page, '2-sheet');
        await page.keyboard.press('Escape');
        await page.goto('about:blank');

        await openShows(page, 'upcoming');
        await button(page, 'Calendar').click();
        const arcuri = new Date();
        arcuri.setDate(arcuri.getDate() + 9);
        if (arcuri.getMonth() !== new Date().getMonth()) await button(page, 'Next month').click();
        await page
          .getByRole('button', { name: new RegExp(`^${daysFromToday(9)}`) })
          .first()
          .click();
        await shot(page, '3-calendar');
        await button(page, 'Year').click();
        await shot(page, '4-calendar-year');

        await button(page, 'Past').click();
        await button(page, 'Timeline').click();
        await expect(page.getByText('Fred Armisen').first()).toBeVisible();
        await shot(page, '5-past');
        await button(page, 'Stats').click();
        await expect(page.getByText('Nate Bargatze').first()).toBeVisible();
        await shot(page, '6-stats');
      });

      test('empty upcoming', async ({ page }) => {
        await seed(page, { 'shows.list': PAST });
        await openShows(page, 'upcoming');
        await page.waitForTimeout(300);
        await shot(page, '7-empty');
      });
    });
  }
}
