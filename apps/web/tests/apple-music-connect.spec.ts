/**
 * The page that connects Apple Music, with Apple's script and our two routes
 * stubbed. The page's content security policy is the real one, so this also
 * shows that it lets Apple's script in.
 */

import { test, expect, type Page } from '@playwright/test';

/** `firstHangs`: Apple's window never answers the first attempt. */
async function stubApple(page: Page, opts: { token: string | null; firstHangs?: boolean }) {
  const bodies: Record<string, unknown>[] = [];
  await page.route('https://js-cdn.music.apple.com/**', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.MusicKit = {
        configure: async () => {},
        getInstance: () => ({ authorize: async () => {
          window.attempts = (window.attempts ?? 0) + 1;
          if (${!!opts.firstHangs} && window.attempts === 1) {
            return new Promise((_, reject) => { window.closeApple = () => reject('Unauthorized'); });
          }
          if (window.secondHangs) return new Promise(() => {});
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

test("can start again while Apple's window is stuck", async ({ page }) => {
  const bodies = await stubApple(page, { token: 'user-token', firstHangs: true });
  await page.goto('/connect/apple-music');
  await page.getByRole('button', { name: 'Continue to Apple' }).click();
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByRole('heading', { name: 'Apple Music is connected' })).toBeVisible();
  expect(bodies).toContainEqual({ failure: 'restarted' });
  expect(bodies).toContainEqual({ userToken: 'user-token' });
});

test("notices Apple's window closing after starting again", async ({ page }) => {
  const bodies = await stubApple(page, { token: 'user-token', firstHangs: true });
  await page.goto('/connect/apple-music');
  await page.evaluate(() => Object.assign(window, { secondHangs: true }));
  await page.getByRole('button', { name: 'Continue to Apple' }).click();
  await page.getByRole('button', { name: 'Start again' }).click();
  await page.evaluate(() => (window as unknown as { closeApple(): void }).closeApple());
  await expect(page.getByRole('button', { name: 'Continue to Apple' })).toBeEnabled();
  expect(bodies).toContainEqual({ failure: 'no_answer' });
});

test('says connected when another window finished it', async ({ page }) => {
  await stubApple(page, { token: 'user-token', firstHangs: true });
  await page.goto('/connect/apple-music');
  await page.getByRole('button', { name: 'Continue to Apple' }).click();
  await expect(page.getByRole('button', { name: 'Start again' })).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem('showbook:apple-music-connected', String(Date.now()));
    (window as unknown as { closeApple(): void }).closeApple();
  });
  await expect(page.getByRole('heading', { name: 'Apple Music is connected' })).toBeVisible();
});

test('can retry a save that failed without asking Apple again', async ({ page }) => {
  const bodies = await stubApple(page, { token: 'user-token' });
  await page.goto('/connect/apple-music');
  await expect(page.getByRole('button', { name: 'Continue to Apple' })).toBeEnabled();
  await page.route('**/api/apple-music/connect', (route) =>
    route.fulfill({ status: 502, json: { error: 'unavailable' } }), { times: 1 });
  await page.getByRole('button', { name: 'Continue to Apple' }).click();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Apple Music is connected' })).toBeVisible();
  expect(bodies.at(-1)).toEqual({ userToken: 'user-token' });
});

test.describe('when Apple comes back to the page itself', () => {
  const answer = Buffer.from(JSON.stringify({ musicUserToken: 'returned-token' })).toString('base64');

  test('finishes for the app, in the window Apple used', async ({ page }) => {
    const bodies = await stubApple(page, { token: 'unused', firstHangs: true });
    await page.goto('/connect/apple-music#ticket=the-ticket');
    await page.getByRole('button', { name: 'Continue to Apple' }).click();
    await expect(page.getByRole('button', { name: 'Start again' })).toBeVisible();
    await page.goto('about:blank');
    await page.goto(`/connect/apple-music#${answer}`);
    await expect(page.getByRole('link', { name: 'Open Showbook' })).toBeVisible();
    expect(bodies.at(-1)).toEqual({ ticket: 'the-ticket', userToken: 'returned-token' });
    expect(page.url()).not.toContain(answer);
  });

  test('ignores an answer this tab never asked for', async ({ page }) => {
    const bodies = await stubApple(page, { token: 'unused' });
    await page.goto(`/connect/apple-music#${answer}`);
    await expect(page.getByRole('button', { name: 'Continue to Apple' })).toBeEnabled();
    expect(JSON.stringify(bodies)).not.toContain('returned-token');
    expect(page.url()).not.toContain('#');
  });
});
