import { expect, request as playwrightRequest, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedSession, type TestSession } from './session';

// Shared by the README gallery and the store listing captures. Opt-in: both
// specs are skipped unless README_SCREENSHOTS=1, so `pnpm mobile:web:test`
// never runs them. Run them through `pnpm screenshots:readme` / `:store`.
//
// No mocks: the web half has already seeded the account on the web server
// at README_WEB_URL, and every /api and /media-uploads request the bundle
// makes is forwarded there with that account's session cookie. So the
// phone screens show the same shows, photos and setlists as the web ones.
// Artist, venue and cover photos come from the web half's per-run cache of
// the Commons files instead of the image proxies.

export const RUN = process.env.README_SCREENSHOTS === '1';
export const OUT_DIR = process.env.README_SCREENSHOTS_DIR ?? join(__dirname, '../.screenshots/readme');
const WEB_URL = process.env.README_WEB_URL ?? 'https://localhost:3003';
const USER = { email: 'alex.rivera@showbook.dev', name: 'Alex Rivera' };

// The bundle needs a stored session to get past the sign-in gate; the
// bearer token itself is dropped when requests are forwarded.
const SESSION: TestSession = {
  token: 'readme-screenshots-token',
  user: { id: 'readme-user', email: USER.email, name: USER.name, image: null },
};

let cookie = '';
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
  // The bundle has no API URL, so some screens ask for the stored Commons
  // file directly instead of going through the image proxy.
  await page.route(/^https:\/\/commons\.wikimedia\.org\//, async (route) => {
    const wanted = decodeURIComponent(route.request().url());
    const key = Object.keys(photos).find((k) => decodeURIComponent(k) === wanted);
    await (key ? route.fulfill({ path: photos[key]! }) : route.continue());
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

export async function open(page: Page, theme: 'light' | 'dark', path: string): Promise<void> {
  await seedSession(page, SESSION);
  await page.addInitScript((t) => {
    window.localStorage.setItem('secureStore::showbook.theme.preference', t);
  }, theme);
  // React Native Web writes `font-family:Figtree 600` unquoted. A family name
  // with a bare number is invalid CSS, so the browser drops the rule and falls
  // back to a system font; quote it so the pictures match the native app.
  await page.addInitScript(() => {
    const insertRule = CSSStyleSheet.prototype.insertRule;
    CSSStyleSheet.prototype.insertRule = function (rule: string, index?: number) {
      return insertRule.call(this, rule.replace(/font-family:\s*(Figtree \d+)/g, 'font-family:"$1"'), index);
    };
  });
  await forwardToWeb(page);
  await page.goto(path);
}

export async function capture(page: Page, name: string): Promise<void> {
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
  const figtree = await page.evaluate(() =>
    Array.from(document.querySelectorAll('div,span')).some((el) => getComputedStyle(el).fontFamily.includes('Figtree')),
  );
  expect(figtree, 'text set in Figtree').toBe(true);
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

export async function prepare(): Promise<{ fontainesPast: string; mitskiUpcoming: string }> {
  mkdirSync(OUT_DIR, { recursive: true });
  const fixture = JSON.parse(readFileSync(join(OUT_DIR, 'readme-fixture.json'), 'utf8'));
  photos = fixture.photos;
  cookie = await signIn();
  return fixture.ids;
}
