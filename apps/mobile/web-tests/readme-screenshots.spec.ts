import { test, expect, request as playwrightRequest, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedSession, type TestSession } from './helpers/session';
import { IPAD_11_LANDSCAPE } from './helpers/viewports';

// README gallery capture (mobile half): iPhone Home and Show detail in dark,
// iPad Shows split view in light. Opt-in: skipped unless
// README_SCREENSHOTS=1, so `pnpm mobile:web:test` never runs it. Run it
// through `pnpm screenshots:readme`.
//
// No mocks: the web half has already seeded the account on the web server
// at README_WEB_URL, and every /api and /media-uploads request the bundle
// makes is forwarded there with that account's session cookie. So the
// phone screens show the same shows, photos and setlists as the web ones.
// Artist, venue and cover photos come from the web half's per-run cache of
// the Commons files instead of the image proxies.

const RUN = process.env.README_SCREENSHOTS === '1';
const OUT_DIR = process.env.README_SCREENSHOTS_DIR ?? join(__dirname, '.screenshots/readme');
const WEB_URL = process.env.README_WEB_URL ?? 'https://localhost:3003';
const USER = { email: 'alex.rivera@showbook.dev', name: 'Alex Rivera' };

// The bundle needs a stored session to get past the sign-in gate; the
// bearer token itself is dropped when requests are forwarded.
const SESSION: TestSession = {
  token: 'readme-screenshots-token',
  user: { id: 'readme-user', email: USER.email, name: USER.name, image: null },
};

let cookie = '';
let ids: { fontainesPast: string; mitskiUpcoming: string };
// Proxy path -> cached photo file, from the web half (see cachedPhoto there).
let photos: Record<string, string> = {};

async function signIn(): Promise<string> {
  const api = await playwrightRequest.newContext({ baseURL: WEB_URL, ignoreHTTPSErrors: true });
  const res = await api.get(
    `/api/test/login?email=${encodeURIComponent(USER.email)}&name=${encodeURIComponent(USER.name)}&spotify=0`,
    { maxRedirects: 0 },
  );
  const setCookie =
    res
      .headersArray()
      .find((h) => h.name.toLowerCase() === 'set-cookie' && h.value.includes('session-token='))?.value ?? '';
  await api.dispose();
  const pair = setCookie.split(';')[0] ?? '';
  expect(pair, 'session cookie from /api/test/login').toContain('session-token=');
  return pair;
}

async function forwardToWeb(page: Page): Promise<void> {
  // Some screens load an artist photo from its stored Commons URL instead of
  // the proxy route. The app may encode the URL differently from the fixture.
  await page.route('https://commons.wikimedia.org/**', async (route) => {
    const wanted = decodeURIComponent(route.request().url());
    const match = Object.keys(photos).find((key) => decodeURIComponent(key) === wanted);
    if (match) await route.fulfill({ path: photos[match]! });
    else await route.continue();
  });
  await page.route(/\/(api|media-uploads)\//, async (route) => {
    const url = new URL(route.request().url());
    const local = photos[url.pathname];
    if (local) {
      await route.fulfill({ path: local });
      return;
    }
    const headers: Record<string, string> = { ...route.request().headers(), cookie };
    delete headers.authorization;
    delete headers.host;
    delete headers.origin;
    const response = await route.fetch({ url: `${WEB_URL}${url.pathname}${url.search}`, headers });
    await route.fulfill({ response });
  });
}

async function open(page: Page, theme: 'light' | 'dark', path: string): Promise<void> {
  await seedSession(page, SESSION);
  await page.addInitScript((t) => {
    window.localStorage.setItem('secureStore::showbook.theme.preference', t);
  }, theme);
  await forwardToWeb(page);
  await page.goto(path);
}

async function capture(page: Page, name: string): Promise<void> {
  await page.addStyleTag({
    content: `* { caret-color: transparent !important; } *:focus, *:focus-visible { outline: none !important; }`,
  });
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images).map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              img.addEventListener('load', () => resolve(), { once: true });
              img.addEventListener('error', () => resolve(), { once: true });
            }),
      ),
    );
  });
  const broken = await page.evaluate(() =>
    Array.from(document.images)
      .filter((img) => img.getBoundingClientRect().width > 0 && img.naturalWidth === 0)
      .map((img) => img.currentSrc || img.src),
  );
  expect(broken, 'broken images on the page').toEqual([]);
  // A missing photo falls back to an initials monogram rather than a broken
  // image, so check for those too (the web half does the same).
  const monograms = await page
    .locator('[data-testid="remote-image-monogram"]')
    .evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.textContent));
  expect(monograms, 'initials fallbacks on the page').toEqual([]);
  const vp = page.viewportSize();
  if (vp) await page.mouse.move(vp.width - 1, vp.height - 1);
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(OUT_DIR, `${name}.png`), animations: 'disabled', caret: 'hide' });
}

test.describe('README screenshots (mobile)', () => {
  test.skip(!RUN, 'set README_SCREENSHOTS=1 to capture');
  // The web server runs `next dev --experimental-https` with a local cert.
  test.use({ ignoreHTTPSErrors: true });

  test.beforeAll(async () => {
    mkdirSync(OUT_DIR, { recursive: true });
    ({ ids, photos } = JSON.parse(readFileSync(join(OUT_DIR, 'readme-fixture.json'), 'utf8')));
    cookie = await signIn();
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
