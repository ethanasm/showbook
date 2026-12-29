import { test, expect } from '@playwright/test';
import { RUN, capture, open, prepare } from './helpers/readme-capture';
import { IPAD_11_LANDSCAPE } from './helpers/viewports';

// README gallery capture (mobile half): iPhone Home and Show detail in dark,
// iPad Shows split view in light. How it works: helpers/readme-capture.ts.

test.describe('README screenshots (mobile)', () => {
  test.skip(!RUN, 'set README_SCREENSHOTS=1 to capture');
  // The web server runs `next dev --experimental-https` with a local cert.
  test.use({ ignoreHTTPSErrors: true });

  let ids: Awaited<ReturnType<typeof prepare>>;
  test.beforeAll(async () => {
    ids = await prepare();
  });

  test.describe('iPhone', () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark' });

    test('home dark', async ({ page }) => {
      await open(page, 'dark', '/');
      await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('get-started-card')).toHaveCount(0);
      await capture(page, 'iphone-home-dark');
    });

    test('show detail dark', async ({ page }) => {
      await open(page, 'dark', `/show/${ids.fontainesPast}`);
      await expect(page.getByText('Fontaines D.C.').first()).toBeVisible({ timeout: 20_000 });
      await capture(page, 'iphone-show-detail-dark');
    });
  });

  test.describe('iPad', () => {
    test.use({ viewport: IPAD_11_LANDSCAPE, deviceScaleFactor: 2, colorScheme: 'light' });

    test('shows split view light', async ({ page }) => {
      await open(page, 'light', '/shows');
      await expect(page.getByText('Select a show')).toBeVisible({ timeout: 20_000 });
      // The tablet list opens on Past; select the most recent show in place.
      await page.getByText('Fontaines D.C.', { exact: true }).first().click();
      const detail = page.getByTestId('show-detail-tabs-root');
      await expect(detail).toBeVisible({ timeout: 10_000 });
      // Setlist tab: the Overview's venue mini-map is a blank placeholder in
      // the web bundle (no react-native-maps on web).
      await detail.getByTestId('show-tab-setlist').click();
      await expect(detail.getByText('Starburster').first()).toBeVisible();
      await expect(page.getByText('Select a show')).toHaveCount(0);
      await capture(page, 'ipad-shows-light');
    });
  });
});
