import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';

async function loginAndSeed(page: Page) {
  await loginAndSeedAsWorker(page);
}

test.describe('Global search', () => {
  test.beforeEach(async ({ page }) => {
    await loginAndSeed(page);
  });

  test('opens with ⌘K and finds shows, artists, venues', async ({ page }) => {
    await page.goto('/home');
    await page.waitForLoadState('networkidle');

    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByTestId('global-search-panel')).toBeVisible();

    await page.getByTestId('global-search-input').fill('madison');
    await expect(page.getByTestId('global-search-result-venue').first()).toBeVisible({ timeout: 5000 });

    // Clear and search for an artist
    await page.getByTestId('global-search-input').fill('radio');
    await expect(page.getByTestId('global-search-result-performer').first()).toBeVisible({ timeout: 5000 });
  });

  test('clicking a show result navigates to /shows/[id]', async ({ page }) => {
    await page.goto('/home');
    await page.waitForLoadState('networkidle');

    await page.keyboard.press('ControlOrMeta+k');
    await page.getByTestId('global-search-input').fill('radiohead');
    await page.getByTestId('global-search-result-show').first().waitFor({ state: 'visible' });
    await page.getByTestId('global-search-result-show').first().click();
    await page.waitForURL(/\/shows\/[0-9a-f-]+/);
  });

  test('Escape closes the modal', async ({ page }) => {
    await page.goto('/home');
    // Wait for the keyboard handler in GlobalSearch.tsx to register before
    // dispatching the ⌘K. networkidle alone wasn't enough — the listener
    // registers in a useEffect that runs after first paint.
    await page.waitForLoadState('networkidle');
    await page.getByTestId('global-search-trigger').or(page.locator('body')).first().waitFor();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByTestId('global-search-panel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('global-search-panel')).toHaveCount(0);
  });

  // The top bar's search button ("global-search-trigger") is the entry
  // point at every width, so both projects run this.
  test('header search button opens the palette', async ({ page }) => {
    await page.goto('/home');
    await page.waitForLoadState('networkidle');
    await page.getByTestId('global-search-trigger').click();
    await expect(page.getByTestId('global-search-panel')).toBeVisible();
  });

  // Future shows come from Ticketmaster, which CI has no key for, so the
  // (unbatched) search.futureShows request is mocked.
  test.describe('future show on Ticketmaster', () => {
    const ticketUrl = 'https://www.ticketmaster.com/phoenix-brooklyn-ny/event/1C00PHX';

    test.beforeEach(async ({ page, context }) => {
      await page.route('**/api/trpc/search.futureShows**', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            result: {
              data: {
                json: [
                  {
                    tmEventId: 'tm-linked',
                    title: 'Phoenix',
                    date: '2099-03-14',
                    kind: 'concert',
                    venueName: 'Brooklyn Steel',
                    venueCity: 'Brooklyn',
                    performers: [],
                    ticketUrl,
                  },
                ],
              },
            },
          }),
        }),
      );
      // Keep the new tab off the network.
      await context.route('https://www.ticketmaster.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'text/html', body: '<title>TM</title>' }),
      );

      await page.goto('/home');
      await page.waitForLoadState('networkidle');
      await page.getByTestId('global-search-trigger').click();
      await page.getByTestId('global-search-input').fill('zzphoenix');
      await expect(page.getByTestId('global-search-result-future-show')).toBeVisible({
        timeout: 5000,
      });
    });

    test('the highlighted row shows Tickets and ⌘↵ opens it', async ({ page, context }) => {
      // The only result is highlighted, so its Tickets link shows.
      const tickets = page.getByTestId('global-search-future-show-tickets');
      await expect(tickets).toBeVisible();
      await expect(tickets).toHaveAttribute('href', ticketUrl);

      const popup = context.waitForEvent('page');
      await page.getByTestId('global-search-input').press('ControlOrMeta+Enter');
      expect((await popup).url()).toBe(ticketUrl);
      await expect(page).toHaveURL(/\/home/);
    });

    test('clicking Tickets opens a new tab and does not add the show', async ({
      page,
      context,
    }) => {
      const popup = context.waitForEvent('page');
      await page.getByTestId('global-search-future-show-tickets').click();
      expect((await popup).url()).toBe(ticketUrl);
      await expect(page.getByTestId('global-search-panel')).toHaveCount(0);
      await expect(page).toHaveURL(/\/home/);
    });
  });
});
