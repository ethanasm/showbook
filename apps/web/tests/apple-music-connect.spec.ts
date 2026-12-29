/**
 * The page that connects Apple Music, with Apple's script and our two routes
 * stubbed. The page's content security policy is the real one, so this also
 * shows that it lets Apple's script in.
 */

import { test, expect, type Page } from '@playwright/test';

async function stubApple(page: Page, opts: { token: string | null }) {
  const bodies: Record<string, unknown>[] = [];
  await page.route('https://js-cdn.music.apple.com/**', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.MusicKit = {
        configure: async () => {},
        getInstance: () => ({ authorize: async () => {
          const token = ${JSON.stringify(opts.token)};
          if (!token) throw new Error('canceled');
          localStorage.setItem('music.test', token);
          return token;
        } }),
      };
      document.dispatchEvent(new Event('musickitloaded'));`,
    }),
  );
  await page.route('**/api/apple-music/*', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    bodies.push(body);
    await route.fulfill({
      json: route.request().url().endsWith('/session')
        ? { developerToken: 'dev' }
        : body.ticket
          ? { claim: 'sealed-claim' }
          : { ok: true },
    });
  });
  return bodies;
}

test('connects from the web and leaves no token in the browser', async ({ page }) => {
  const bodies = await stubApple(page, { token: 'user-token' });
  await page.goto('/connect/apple-music');
  await page.getByRole('button', { name: 'Continue to Apple' }).click();
  await expect(page.getByRole('heading', { name: 'Apple Music is connected' })).toBeVisible();
  expect(bodies.at(-1)).toEqual({ userToken: 'user-token' });
  expect(await page.evaluate(() => localStorage.getItem('music.test'))).toBeNull();
});

test('hands the app a claim and takes the ticket out of the address', async ({ page }) => {
  const bodies = await stubApple(page, { token: 'user-token' });
  await page.goto('/connect/apple-music#ticket=the-ticket');
  await page.getByRole('button', { name: 'Continue to Apple' }).click();
  await expect(page.getByRole('link', { name: 'Open Showbook' })).toHaveAttribute(
    'href',
    'showbook://apple-music/connected?claim=sealed-claim',
  );
  // The session call and the connect call both carry it.
  expect(new Set(bodies.map((b) => b.ticket))).toEqual(new Set(['the-ticket']));
  expect(page.url()).not.toContain('the-ticket');
});

test('says so when the sign-in is canceled, and can try again', async ({ page }) => {
  const bodies = await stubApple(page, { token: null });
  await page.goto('/connect/apple-music');
  await page.getByRole('button', { name: 'Continue to Apple' }).click();
  await expect(page.getByTestId('connect-apple-music').getByRole('alert')).toContainText(
    "wasn't connected",
  );
  await expect(page.getByRole('button', { name: 'Continue to Apple' })).toBeEnabled();
  await expect.poll(() => bodies.at(-1)).toEqual({ failure: 'other' });
});

test("gives Apple's window what it needs: where it came from, and our icon", async ({ page, context }) => {
  await stubApple(page, { token: 'user-token' });
  await context.route('https://authorize.music.apple.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Apple</title>' }),
  );
  await page.goto('/connect/apple-music#ticket=the-ticket');
  await expect(page.getByRole('button', { name: 'Continue to Apple' })).toBeEnabled();
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(() => void window.open('https://authorize.music.apple.com/woa', 'apple')),
  ]);
  await popup.waitForLoadState();
  // Without a referrer Apple's page never answers ours.
  expect(await popup.evaluate(() => document.referrer)).toBe(`${new URL(page.url()).origin}/`);

  const icon = await page.locator('link[rel="apple-touch-icon"]').first().getAttribute('href');
  const response = await page.request.get(icon!);
  expect(response.ok()).toBe(true);
  expect(response.headers()['content-type']).toContain('image/png');
});
