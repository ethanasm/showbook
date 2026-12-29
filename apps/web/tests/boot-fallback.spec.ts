import { test, expect } from '@playwright/test';
import { BOOT_GRACE_MS } from '../lib/boot-fallback';

test.describe('Page scripts fail to load', () => {
  test('offers a reload, which recovers once the files are back', async ({ page }) => {
    await page.route('**/_next/static/**/*.js*', (route) =>
      route.fulfill({ status: 404, body: 'Not Found' }),
    );
    await page.goto('/signin');

    const bar = page.getByRole('alert').filter({ hasText: /didn't finish loading/ });
    await expect(bar).toBeVisible();
    const reload = bar.getByRole('button', { name: 'Reload' });
    await expect(reload).toBeInViewport();

    await page.unroute('**/_next/static/**/*.js*');
    await reload.click();
    await expect(page.getByRole('button', { name: /sign in with google/i })).toBeVisible();
    // The inline script hides the bar again as soon as React reports in.
    await page.waitForFunction(() => document.readyState === 'complete');
    await expect(page.locator('#boot-fallback')).toHaveCount(0);
  });

  test('appears after the grace period when nothing reported an error', async ({ page }) => {
    await page.clock.install();
    await page.route('**/_next/static/**/*.js*', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: '' }),
    );
    await page.goto('/signin');
    await expect(page.locator('#boot-fallback')).toHaveCount(0);
    await page.clock.fastForward(BOOT_GRACE_MS + 1_000);
    await expect(page.locator('#boot-fallback')).toBeVisible();
  });

  test('stays out of the way on a normal load', async ({ page }) => {
    await page.goto('/signin');
    await page.waitForTimeout(500);
    await expect(page.locator('#boot-fallback')).toHaveCount(0);
  });
});
