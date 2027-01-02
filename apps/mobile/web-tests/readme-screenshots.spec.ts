import { test, expect } from '@playwright/test';
import { RUN, capture, open, prepare } from './helpers/readme-capture';

// README gallery capture (mobile half): three iPhone screens, shown in a row.
// How it works: helpers/readme-capture.ts.

test.describe('README screenshots (mobile)', () => {
  test.skip(!RUN, 'set README_SCREENSHOTS=1 to capture');
  // The web server runs `next dev --experimental-https` with a local cert.
  test.use({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });

  let ids: Awaited<ReturnType<typeof prepare>>;
  test.beforeAll(async () => {
    ids = await prepare();
  });

  // A screen can still be loading something it doesn't show; that request
  // must not fail the test when the page closes.
  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('home dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page, 'dark', '/');
    await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('get-started-card')).toHaveCount(0);
    await capture(page, 'iphone-home-dark');
  });

  test('predicted setlist light', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await open(page, 'light', `/show/${ids.mitskiUpcoming}`);
    await page.getByTestId('show-tab-setlist').click({ timeout: 20_000 });
    await expect(page.getByText('My Love Mine All Mine').first()).toBeVisible();
    await capture(page, 'iphone-predicted-setlist-light');
  });

  test('photos dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page, 'dark', `/show/${ids.fontainesPast}`);
    await page.getByTestId('show-tab-media').click({ timeout: 20_000 });
    await expect(page.locator('img[src*="media-uploads"]').first()).toBeVisible({ timeout: 20_000 });
    await capture(page, 'iphone-photos-dark');
  });
});
