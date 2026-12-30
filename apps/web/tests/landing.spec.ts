import { test, expect } from '@playwright/test';
import { loginAsWorker } from './helpers/auth';

test.describe('Public home page', () => {
  // Google reads the page the server sends, without signing in or following redirects.
  test('answers at / with everything Google checks, without a redirect', async ({ request }) => {
    const res = await request.get('/', { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain('<title>Showbook</title>');
    expect(html).toContain('Showbook keeps track of the concerts, plays, comedy nights and festivals');
    expect(html).toContain('Google shares your name, email address and profile picture');
    expect(html).toContain('Gmail import is optional');
    expect(html).toContain('href="/privacy"');
    expect(html).not.toMatch(/Spotify|Apple Music/);
  });

  test('leads to sign-in and the demo', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/signin$/);
    await page.goto('/');
    await page.getByRole('button', { name: 'Try the demo' }).click();
    await page.waitForURL('**/home');
  });

  test('signed-in people still land on Home', async ({ page }) => {
    await loginAsWorker(page);
    await page.goto('/');
    await expect(page).toHaveURL(/\/home$/);
  });

  test('fits every width', async ({ page }) => {
    for (const width of [320, 390, 820, 900, 1280, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');
      const extra = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(extra, `${width}px`).toBeLessThanOrEqual(0);
    }
  });
});
