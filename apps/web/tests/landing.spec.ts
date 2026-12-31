import { test, expect } from '@playwright/test';
import { loginAsWorker } from './helpers/auth';
import { expectNoHorizontalOverflow } from './helpers/audit';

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
    expect(html).not.toMatch(/Spotify|Apple Music|subscri|free trial|\$\d+(\.\d+)? a (month|year)/i);
  });

  test('Google sign-in starts here and keeps where to go afterwards', async ({ page, context }) => {
    // The server still reads Google's public configuration to build the address,
    // so this needs the network; Google's own page is faked.
    await page.route('https://accounts.google.com/**', (route) => route.fulfill({ body: 'Google' }));
    await page.goto('/?callbackUrl=%2Fshows%3Fview%3Dpast');
    await page.getByRole('button', { name: 'Sign in with Google' }).click();
    await page.waitForURL('https://accounts.google.com/**');
    const cookie = (await context.cookies()).find((c) => c.name.endsWith('authjs.callback-url'));
    expect(decodeURIComponent(cookie?.value ?? '')).toMatch(/\/shows\?view=past$/);
  });

  test('old sign-in links lead here with their error and destination', async ({ page }) => {
    await page.goto('/signin?error=AtCapacity&callbackUrl=%2Fshows');
    await expect(page).toHaveURL(/\/\?error=AtCapacity&callbackUrl=(%2F|\/)shows$/);
    await expect(page.locator('.signin__error')).toContainText("isn't taking new accounts");
  });

  test('pages that need an account lead here', async ({ page }) => {
    await page.goto('/shows');
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
    await page.goto('/oauth/authorize?client_id=x');
    await expect(page).toHaveURL(/\/\?callbackUrl=%2Foauth%2Fauthorize%3Fclient_id%3Dx$/);
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  });

  test('signed-in people go to Home, or where they were headed', async ({ page }) => {
    await loginAsWorker(page);
    await page.goto('/');
    await expect(page).toHaveURL(/\/home$/);
    await page.goto('/?callbackUrl=%2Fshows');
    await expect(page).toHaveURL(/\/shows$/);
    await page.goto('/?callbackUrl=https%3A%2F%2Fexample.com');
    await expect(page).toHaveURL(/\/home$/);
  });

  test('the demo account goes to Home, and can sign in for real when a page asks for it', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Try the demo' }).click();
    await page.waitForURL('**/home');
    await page.goto('/');
    await expect(page).toHaveURL(/\/home$/);
    await page.goto('/?callbackUrl=%2Foauth%2Fauthorize');
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  });

  test('fits every width', async ({ page }) => {
    for (const width of [320, 390, 820, 900, 1280, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');
      await expectNoHorizontalOverflow(page);
    }
  });
});
