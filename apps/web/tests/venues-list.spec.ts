import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';

async function loginAndSeed(page: Page) {
  await loginAndSeedAsWorker(page);
}

// Next.js streaming SSR temporarily places the page content inside a
// `<div hidden id="S:0">` before React hydration relocates / removes it.
// While that hidden duplicate is in the DOM, every selector matches twice,
// which trips strict-mode locators. Wait for hydration to clear it.
async function gotoVenues(page: Page) {
  await page.goto('/venues');
  await page.waitForFunction(
    () => !document.querySelector('[id^="S:"][hidden]'),
  );
  await page.waitForSelector('a[href^="/venues/"]', { timeout: 10000 });
}

test.describe('Venues list page', () => {
  test.beforeEach(async ({ page }) => {
    await loginAndSeed(page);
  });

  test('loads with seeded venues', async ({ page }) => {
    await gotoVenues(page);

    // Several known seeded venues should appear.
    for (const name of [
      'Madison Square Garden',
      'Brooklyn Steel',
      'Gershwin Theatre',
      'The Beacon Theatre',
    ]) {
      await expect(page.getByText(name).first()).toBeVisible();
    }

    await page.screenshot({
      path: 'test-results/screenshots/venues-list.png',
      fullPage: true,
    });
  });

  test('search filters by name and city', async ({ page }) => {
    await gotoVenues(page);

    const search = page.getByRole('searchbox', { name: /filter venues/i });
    await search.fill('Brooklyn');

    await expect(page.getByText('Brooklyn Steel')).toBeVisible();
    await expect(page.getByText('Madison Square Garden')).toHaveCount(0);
  });

  test('past column default sort is desc and toggles asc', async ({ page }) => {
    await gotoVenues(page);

    const pastHeader = page.getByRole('button', { name: 'Past' });
    await expect(pastHeader).toHaveAttribute('data-sort-active', 'desc');

    await pastHeader.click();
    await expect(pastHeader).toHaveAttribute('data-sort-active', 'asc');
  });

  test('clicking city header sorts alphabetically', async ({ page }) => {
    // Below 1200px the sort controls are a chip row instead of table
    // headers, but every width class still offers a City sort button.
    await gotoVenues(page);

    const cityHeader = page.getByRole('button', { name: 'City' });
    await cityHeader.click();
    await expect(cityHeader).toHaveAttribute('data-sort-active', 'asc');
  });

  test('linked sources reflect Ticketmaster state', async ({ page }) => {
    // The old TM / Places icons are plain text now ("Ticketmaster, Places"
    // or "Not linked") and show at every width class.
    await gotoVenues(page);

    // Madison Square Garden has a TM ID seeded; Brooklyn Steel does not.
    const msgLinked = page
      .getByTestId('venue-row')
      .filter({ hasText: 'Madison Square Garden' })
      .getByTestId('venue-linked');
    const bsLinked = page
      .getByTestId('venue-row')
      .filter({ hasText: 'Brooklyn Steel' })
      .getByTestId('venue-linked');

    await expect(msgLinked).toHaveAttribute('data-tm-linked', 'true');
    await expect(msgLinked).toContainText('Ticketmaster');
    await expect(bsLinked).toHaveAttribute('data-tm-linked', 'false');
    await expect(bsLinked).not.toContainText('Ticketmaster');
  });

  test('renders venue photo via the /api/venue-photo proxy', async ({ page }) => {
    // Intercept the proxy so we don't depend on Google Places being
    // reachable from the CI runner and don't burn API quota. The test
    // is specifically asserting that the client *requests* the proxy
    // URL (i.e. the `<RemoteImage src>` conditional in View.client.tsx
    // didn't short-circuit to null) — which is the failure mode of
    // prior venue-image regressions. The proxy itself is covered by
    // `lib/__tests__/image-proxy.test.ts` and `venue-photo-fetch.test.ts`.
    const PIXEL_PNG = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64',
    );
    await page.route('**/api/venue-photo/*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: PIXEL_PNG,
      }),
    );

    await gotoVenues(page);

    // MSG seeds with a googlePlaceId, so the `src` should be truthy and
    // resolve to the proxy URL — not the monogram fallback.
    const msgRow = page.locator('a[href^="/venues/"]').filter({
      hasText: 'Madison Square Garden',
    });
    const img = msgRow.locator('img').first();
    await expect(img).toHaveAttribute('src', /\/api\/venue-photo\/[0-9a-f-]+/);
  });

  test('row click navigates to venue detail page', async ({ page }) => {
    await gotoVenues(page);

    await page
      .locator('a[href^="/venues/"]')
      .filter({ hasText: 'Madison Square Garden' })
      .first()
      .click();
    await page.waitForURL(/\/venues\/[0-9a-f-]+/);
    await expect(page.locator('body')).toContainText('Madison Square Garden');
  });
});
