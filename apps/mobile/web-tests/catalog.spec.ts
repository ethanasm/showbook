import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  ARTIST_ID,
  SONG_ID,
  VENUE_ID,
  WIDTHS,
  mockCatalogTrpc,
  seedSession,
} from './catalog-fixtures';

// Datebook catalog screens (Venues, Artists, Song, Search) at phone, iPad
// portrait and iPad landscape widths: every control is reachable and at
// least 44pt, nothing scrolls sideways, and the tablet list is a
// list/detail split. tRPC is mocked by catalog-fixtures.

const UPCOMING_ID = '00000000-0000-4000-8000-000000000501';

async function open(page: Page, path: string): Promise<void> {
  await seedSession(page);
  await mockCatalogTrpc(page);
  await page.goto(path);
}

async function expectTarget(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible({ timeout: 20_000 });
  const box = await locator.boundingBox();
  expect(box, 'control has a box').not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const size of WIDTHS) {
  const tablet = size.width >= 900;

  test.describe(`catalog controls at ${size.label}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('venues list: back, filter, rows and the tablet split', async ({ page }) => {
      await open(page, '/venues');
      const row = page.getByTestId(`venue-row-${VENUE_ID}`);
      await expect(row).toBeVisible({ timeout: 20_000 });
      await expectTarget(page.getByRole('button', { name: 'Back' }).first());
      await expect(page.getByLabel('Filter venues')).toBeVisible();
      await expectNoSidewaysScroll(page);

      if (tablet) {
        await expect(page.getByTestId('venues-split')).toBeVisible();
        // The first row is selected, so its detail is already showing.
        await expect(page.getByTestId('venue-follow-button')).toBeVisible();
      } else {
        await expect(page.getByTestId('venues-split')).toHaveCount(0);
      }

      await page.getByLabel('Filter venues').fill('Castro');
      await expect(page.getByText('The Castro Theatre').first()).toBeVisible();
      await expect(row).toHaveCount(0);
    });

    test('artists list: back, filter, rows and the tablet split', async ({ page }) => {
      await open(page, '/artists');
      await expect(page.getByTestId(`artist-row-${ARTIST_ID}`)).toBeVisible({ timeout: 20_000 });
      await expectTarget(page.getByRole('button', { name: 'Back' }).first());
      await expect(page.getByLabel('Filter artists')).toBeVisible();
      await expectNoSidewaysScroll(page);
      if (tablet) {
        await expect(page.getByTestId('artists-split')).toBeVisible();
        await expect(page.getByTestId('artist-follow-button')).toBeVisible();
      } else {
        await expect(page.getByTestId('artists-split')).toHaveCount(0);
        await page.getByTestId(`artist-row-${ARTIST_ID}`).click();
        await expect(page).toHaveURL(new RegExp(`/artists/${ARTIST_ID}`));
      }
    });

    test('venue detail: follow, rename, maps, admin location and row sheets', async ({ page }) => {
      await open(page, `/venues/${VENUE_ID}`);
      await expectTarget(page.getByTestId('venue-follow-button'));
      await expectTarget(page.getByTestId('venue-rename-button'));
      await expectTarget(page.getByTestId('venue-open-in-google-maps'));
      await expectTarget(page.getByTestId('venue-edit-location-button'));
      await expectTarget(page.getByRole('button', { name: 'Back' }).first());
      await expectNoSidewaysScroll(page);

      const upcomingMore = page.getByTestId(`venue-upcoming-more-${UPCOMING_ID}`);
      await expectTarget(upcomingMore);
      await upcomingMore.click();
      await expect(page.getByText('Mark as ticketed')).toBeVisible();
      // Same header as the announcement's sheet on Discover.
      await expect(page.getByTestId('announcement-action-title')).toHaveText('Pllush');
      await expect(
        page.getByTestId('sheet-panel').getByText('Concert at Bottom of the Hill, San Francisco'),
      ).toBeVisible();
      await page.keyboard.press('Escape');
    });

    test('venue detail: an upcoming row watches inline, like a Discover row', async ({ page }) => {
      await open(page, `/venues/${VENUE_ID}`);
      const watch = page.getByTestId(`venue-upcoming-watch-${UPCOMING_ID}`);
      await expectTarget(watch);
      await expect(watch).toHaveAccessibleName('Watch Pllush');
      const watched = page.waitForRequest((r) => r.url().includes('discover.watchlist'));
      await watch.click();
      await watched;
      // The tap is the watch toggle only: the row's sheet stays shut.
      await expect(page.getByText('Mark as ticketed')).toHaveCount(0);
    });

    test('venue detail: a second inline tap unwatches instead of watching again', async ({
      page,
    }) => {
      const calls: string[] = [];
      page.on('request', (r) => {
        const m = /discover\.(un)?watchlist/.exec(r.url());
        if (m) calls.push(m[0]);
      });
      let watchedReads = 0;
      page.on('requestfinished', (r) => {
        if (r.url().includes('discover.watchedAnnouncementIds')) watchedReads += 1;
      });
      await open(page, `/venues/${VENUE_ID}`);
      const watch = page.getByTestId(`venue-upcoming-watch-${UPCOMING_ID}`);
      await expect(watch).toHaveAccessibleName('Watch Pllush', { timeout: 20_000 });
      // The cold-start warm-up (lib/cache/warmup.ts) fetches the watched ids
      // itself and writes them over the cache, so a tap while that fetch is in
      // flight is undone on screen. That is an app bug; this case is about the
      // second tap, so let both reads (the screen's, then the warm-up's) land.
      await expect.poll(() => watchedReads, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
      await watch.click();
      // The optimistic watched set flips the button before the server answers.
      await expect(watch).toHaveAccessibleName('Stop watching Pllush');
      await watch.click();
      await expect(watch).toHaveAccessibleName('Watch Pllush');
      await expect.poll(() => calls).toEqual(['discover.watchlist', 'discover.unwatchlist']);
    });

    test('venue detail: a show row More opens the show sheet', async ({ page }) => {
      await open(page, `/venues/${VENUE_ID}`);
      const more = page.getByLabel('More actions for Japanese Breakfast').first();
      await expectTarget(more);
      await more.click();
      await expect(page.getByText('Edit show')).toBeVisible();
      // Same header and ticket row as the show's sheet on the Shows tab.
      await expect(page.getByTestId('show-action-sheet-title')).toHaveText('Japanese Breakfast');
      await expect(
        page.getByRole('button', { name: 'Get tickets on Ticketmaster', exact: true }),
      ).toBeVisible();
    });

    test('artist detail: follow, setlist.fm and row sheets', async ({ page }) => {
      await open(page, `/artists/${ARTIST_ID}`);
      await expectTarget(page.getByTestId('artist-follow-button'));
      await expectTarget(page.getByTestId('artist-open-in-setlistfm'));
      await expectNoSidewaysScroll(page);
      const upcomingMore = page.getByTestId(`artist-upcoming-more-${UPCOMING_ID}`);
      await expectTarget(upcomingMore);
      await upcomingMore.click();
      await expect(page.getByText('Mark as ticketed')).toBeVisible();
      await expect(page.getByTestId('announcement-action-title')).toHaveText('Pllush');
    });

    test('song detail: performer link and timeline rows', async ({ page }) => {
      await open(page, `/songs/${SONG_ID}`);
      await expectTarget(page.getByLabel('Open Wolf Parade'));
      await expectTarget(page.getByLabel(/^Open show on /).first());
      await expectTarget(page.getByRole('button', { name: 'Back' }).first());
      await expectNoSidewaysScroll(page);
    });

    test('search: field, clear, results and follow rows', async ({ page }) => {
      await open(page, '/search');
      const field = page.getByLabel('Search query');
      await expect(field).toBeVisible({ timeout: 20_000 });
      await expectTarget(page.getByRole('button', { name: 'Close search' }));
      await field.fill('wolf');
      await expect(page.getByText('Bottom of the Hill').first()).toBeVisible({ timeout: 20_000 });
      await expectTarget(page.getByRole('button', { name: 'Clear search' }));
      await expectTarget(page.getByTestId('search-discover-artist-att-wolf-alice'));
      await expectNoSidewaysScroll(page);
      if (size.width >= 600) {
        const box = await field.boundingBox();
        expect(box!.width).toBeLessThanOrEqual(640);
      }
    });
  });
}

// Rotating an iPad crosses the 840pt one/two-column switch on the detail
// pages. The sheets' state sits above that switch, so an open sheet stays.
test.describe('catalog rotation', () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test('venue detail: an open upcoming sheet survives 820x1180 -> 1180x820', async ({ page }) => {
    await open(page, `/venues/${VENUE_ID}`);
    await page.getByTestId(`venue-upcoming-more-${UPCOMING_ID}`).click();
    await expect(page.getByText('Mark as ticketed')).toBeVisible();
    await page.setViewportSize({ width: 1180, height: 820 });
    await page.waitForTimeout(500);
    await expect(page.getByText('Mark as ticketed')).toBeVisible();
  });

  test('artist detail: an open show sheet survives 820x1180 -> 1180x820', async ({ page }) => {
    await open(page, `/artists/${ARTIST_ID}`);
    await page.getByLabel('More actions for Japanese Breakfast').first().click();
    await expect(page.getByText('Edit show')).toBeVisible();
    await page.setViewportSize({ width: 1180, height: 820 });
    await page.waitForTimeout(500);
    await expect(page.getByText('Edit show')).toBeVisible();
  });
});
