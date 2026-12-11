import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { widthClassFor } from '../../lib/breakpoints';
import { loginAndSeedAsWorker, loginAsWorker, workerShowId } from './auth';
import { seedLongContent } from './seed';

// Shared by responsive-audit.spec.ts and resize-sweep.spec.ts.

export const AUDIT_WIDTHS = [
  320, 390, 599, 600, 744, 820, 899, 900, 1024, 1180, 1199, 1200, 1366, 1440, 1920,
] as const;

export const AUDIT_PROJECT = 'desktop-dark';

export interface AuditIds {
  showId: string;
  songId: string;
  venueId: string;
  artistId: string;
  longConcertId: string;
  longFestivalId: string;
  noCityVenueId: string;
  oauthQuery: string;
}

export interface AuditRoute {
  /** Stable key: used in test titles, screenshot names and the fixme table. */
  name: string;
  path: (ids: AuditIds) => string;
  /**
   * False: load with no session cookie. 'admin': load as E2E_ADMIN_EMAIL,
   * the one e2e user the e2e server scripts put in ADMIN_EMAILS.
   */
  auth: boolean | 'admin';
  /** True when the app shell (top bar or bottom bar) wraps the page. */
  shell: boolean;
  /** Reseed the worker's user with no venue follows (GetStartedHub variant). */
  noFollows?: boolean;
  /** Runs after load: switch a client-side view or wait for a modal. */
  after?: (page: Page) => Promise<void>;
}

const app = (name: string, path: AuditRoute['path']): AuditRoute => ({ name, path, auth: true, shell: true });
const pub = (name: string, path: AuditRoute['path']): AuditRoute => ({ name, path, auth: false, shell: false });

// W2 to W25 as URL routes. W5 (calendar) and W6 (stats) are client-state
// views inside /shows with no URL or query param, W7/W19-W21 are modals,
// menus and loading states; they are covered through their host routes.
export const AUDIT_ROUTES: AuditRoute[] = [
  app('home', () => '/home'),
  app('discover', () => '/discover'),
  app('shows-upcoming', () => '/shows?view=upcoming'),
  app('shows-past', () => '/shows?view=past'),
  // W5 and W6: calendar and stats are client-state views with no URL, so
  // click the view toggle after load.
  {
    ...app('shows-calendar', () => '/shows?view=past'),
    after: async (page) => {
      await page.getByRole('button', { name: 'Calendar' }).click();
      await page.waitForTimeout(300);
    },
  },
  {
    ...app('shows-stats', () => '/shows?view=past'),
    after: async (page) => {
      await page.getByRole('button', { name: 'Stats' }).click();
      await page.waitForTimeout(300);
    },
  },
  // W7: the import modal has its own query param.
  {
    ...app('shows-import', () => '/shows?view=past&import=gmail'),
    after: async (page) => {
      // BulkImportModal is a hand-rolled overlay with no dialog role yet
      // (Task 2.3 moves it onto Modal), so wait on its consent-step text.
      await page
        .getByText("Review what we'll store before connecting")
        .waitFor({ state: 'visible', timeout: 5000 });
    },
  },
  app('show-detail', (ids) => `/shows/${ids.showId}`),
  app('song-detail', (ids) => `/songs/${ids.songId}`),
  app('add', () => '/add'),
  app('map', () => '/map'),
  app('venues', () => '/venues'),
  app('venue-detail', (ids) => `/venues/${ids.venueId}`),
  app('artists', () => '/artists'),
  app('artist-detail', (ids) => `/artists/${ids.artistId}`),
  app('preferences', () => '/preferences'),
  { name: 'admin', path: () => '/admin', auth: 'admin', shell: true },
  { name: 'admin-eval', path: () => '/admin/eval', auth: 'admin', shell: true },
  // The root not-found page renders outside the app shell today.
  { name: 'not-found', path: () => '/this-route-does-not-exist', auth: true, shell: false },
  // Long-content fixtures: 60-character headliner, 45-artist festival,
  // venue with no city.
  app('long-concert-detail', (ids) => `/shows/${ids.longConcertId}`),
  app('long-festival-detail', (ids) => `/shows/${ids.longFestivalId}`),
  app('no-city-venue-detail', (ids) => `/venues/${ids.noCityVenueId}`),
  pub('signin', () => '/signin'),
  // Authenticated: renders the real consent page for a registered client.
  { name: 'oauth-authorize', path: (ids) => `/oauth/authorize?${ids.oauthQuery}`, auth: true, shell: false },
  pub('privacy', () => '/privacy'),
  pub('terms', () => '/terms'),
  pub('account-deletion', () => '/account-deletion'),
  // W2 Get started hub: shows but no follows. Last, because the specs reseed
  // around it (see seedVariant), which changes every seeded show id.
  {
    ...app('home-get-started', () => '/home'),
    noFollows: true,
    after: async (page) => {
      await page
        .locator('[data-testid="get-started-hub"], [data-testid="get-started-card"]')
        .first()
        .waitFor({ state: 'visible', timeout: 8000 });
    },
  },
];

// ---------------------------------------------------------------------------
// Seeding and auth, once per worker.
// ---------------------------------------------------------------------------

type Cookies = Awaited<ReturnType<BrowserContext['cookies']>>;
let cached: { ids: AuditIds; cookies: Cookies } | null = null;
let adminCookies: Cookies | null = null;

/**
 * The admin routes call notFound() for anyone outside ADMIN_EMAILS. The
 * dev:e2e and start:e2e scripts append this address to ADMIN_EMAILS (and
 * it is the only entry unless you export ADMIN_EMAILS), so the worker users
 * stay non-admin and other screens render as a normal
 * user sees them.
 */
export const E2E_ADMIN_EMAIL = 'e2e-admin@showbook.dev';

const PKCE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const REDIRECT_URI = 'http://localhost:9876/callback';

// The registration endpoint is rate limited and a failing test restarts the
// worker (which re-runs prepareAudit), so register one client per Playwright
// run and share it through a file keyed on the runner's pid.
async function oauthAuthorizeQuery(page: Page): Promise<string> {
  const file = path.join(__dirname, '..', '..', 'test-results', `audit-oauth-${process.ppid}.json`);
  if (existsSync(file)) return readFileSync(file, 'utf8');
  const reg = await page.request.post('/api/oauth/register', {
    data: { client_name: 'Responsive audit client', redirect_uris: [REDIRECT_URI] },
  });
  expect(reg.ok(), `oauth register: ${reg.status()}`).toBeTruthy();
  const { client_id } = (await reg.json()) as { client_id: string };
  const query = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: REDIRECT_URI,
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: 'S256',
    state: 'audit',
  }).toString();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, query);
  return query;
}

async function firstHref(page: Page, path: string, prefix: string): Promise<string> {
  await page.goto(path);
  const link = page.locator(`main a[href^="${prefix}"]`).first();
  await link.waitFor({ state: 'attached' });
  return (await link.getAttribute('href'))!.split('?')[0]!;
}

export async function prepareAudit(browser: Browser): Promise<{ ids: AuditIds; cookies: Cookies }> {
  if (cached) return cached;
  const baseURL = test.info().project.use.baseURL;
  const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await loginAndSeedAsWorker(page);
  const long = await seedLongContent(page);
  const showId = await workerShowId(page, {
    headliner: 'Radiohead',
    venueName: 'Madison Square Garden',
    state: 'past',
  });
  expect(showId, 'seeded Radiohead show').toBeTruthy();
  const venueHref = await firstHref(page, '/venues', '/venues/');
  // The Radiohead artist page lists the songs heard live.
  await page.goto('/artists');
  const radiohead = page.locator('main a[href^="/artists/"]').filter({ hasText: 'Radiohead' }).first();
  const radioheadHref = (await radiohead.getAttribute('href'))!;
  await page.goto(radioheadHref);
  const songLink = page.getByTestId('artist-songs-row').first();
  await songLink.waitFor({ state: 'attached' });
  const songHref = (await songLink.getAttribute('href'))!;

  const oauthQuery = await oauthAuthorizeQuery(page);

  const cookies = await context.cookies();
  await context.close();

  const adminContext = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  const adminPage = await adminContext.newPage();
  await loginAsWorker(adminPage, { email: E2E_ADMIN_EMAIL });
  adminCookies = await adminContext.cookies();
  await adminContext.close();

  cached = {
    cookies,
    ids: {
      showId: showId!,
      songId: songHref.split('/').pop()!,
      venueId: venueHref.split('/').pop()!,
      artistId: radioheadHref.split('/').pop()!,
      longConcertId: long.concertId,
      longFestivalId: long.festivalId,
      noCityVenueId: long.venueId,
      oauthQuery,
    },
  };
  return cached;
}

/** Give a fresh page the worker's session (authenticated routes only). */
export async function openRoute(page: Page, route: AuditRoute, ids: AuditIds, cookies: Cookies) {
  if (route.auth === 'admin') await page.context().addCookies(adminCookies!);
  else if (route.auth) await page.context().addCookies(cookies);
  await page.goto(route.path(ids), { waitUntil: 'domcontentloaded', timeout: 30_000 });
  if (route.after) {
    await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
    await route.after(page);
  }
}

/**
 * Reseed the worker's user for a variant route. `noFollows: true` leaves
 * shows but no venue follows; `false` restores the normal seed (and the long
 * content fixtures). Either way every show id changes, so the cached ids are
 * dropped and the next prepareAudit re-resolves them.
 */
export async function seedVariant(browser: Browser, noFollows: boolean) {
  const baseURL = test.info().project.use.baseURL;
  const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  try {
    const idx = test.info().parallelIndex;
    const res = await context.request.get(`/api/test/seed?worker=${idx}${noFollows ? '&noFollows=1' : ''}`);
    expect(res.ok(), `seed variant: ${res.status()}`).toBeTruthy();
    if (!noFollows) {
      const page = await context.newPage();
      await seedLongContent(page);
    }
  } finally {
    await context.close();
  }
  cached = null;
}

// ---------------------------------------------------------------------------
// Assertions shared by both specs.
// ---------------------------------------------------------------------------

const HIDE_DEV_INDICATOR = `
  [data-nextjs-toast],
  [data-nextjs-dev-tools-button],
  [data-nextjs-dev-tools-menu],
  nextjs-portal { display: none !important; }
`;

export async function hideDevIndicator(page: Page) {
  await page.addStyleTag({ content: HIDE_DEV_INDICATOR });
}

/**
 * Page scroll width. globals.css sets `overflow-x: hidden` on html and body,
 * so `documentElement.scrollWidth` is pinned to the viewport and can never
 * report overflow; <body> is the scroll container that holds the overflowing
 * content, so take the larger of the two.
 */
export async function overflowOf(page: Page) {
  return page.evaluate(() => ({
    scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    inner: window.innerWidth,
  }));
}

export async function expectNoHorizontalOverflow(page: Page) {
  const m = await overflowOf(page);
  expect(m.scroll, `scrollWidth ${m.scroll} exceeds innerWidth ${m.inner}`).toBeLessThanOrEqual(m.inner);
}

/** Elements with a data-testid that render with real content but zero width. */
export async function zeroWidthTestIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-testid]'))) {
      if (!el.checkVisibility()) continue;
      const display = getComputedStyle(el).display;
      if (display === 'contents' || display === 'none') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && (el.textContent ?? '').trim().length > 0) {
        out.push(el.getAttribute('data-testid')!);
      }
    }
    return out;
  });
}

/** The shell matches the width class: bottom bar under 900, top bar from 900. */
export async function expectShellMatchesClass(page: Page, width: number) {
  const cls = widthClassFor(width);
  const topBar = page.locator('nav[aria-label="Primary"]');
  const bottomBar = page.getByTestId('bottom-bar');
  if (cls === 'compact' || cls === 'medium') {
    await expect(bottomBar, `${cls}: bottom bar`).toBeVisible();
    await expect(topBar, `${cls}: no top bar`).toBeHidden();
  } else {
    await expect(topBar, `${cls}: top bar`).toBeVisible();
    await expect(bottomBar, `${cls}: no bottom bar`).toBeHidden();
  }
}

/**
 * The three per-width checks, as a list of failure messages (empty = pass).
 * The audit spec asserts the list is empty.
 */
export async function auditFailures(page: Page): Promise<string[]> {
  const out: string[] = [];
  const m = await overflowOf(page);
  if (m.scroll > m.inner) out.push(`overflow: scrollWidth ${m.scroll} > innerWidth ${m.inner}`);
  const h1 = await page
    .locator('main h1')
    .first()
    .waitFor({ state: 'attached', timeout: 1500 })
    .then(() => true, () => false);
  if (!h1) out.push('main has no h1');
  const clipped = await zeroWidthTestIds(page);
  if (clipped.length > 0) out.push(`zero-width data-testid: ${clipped.join(', ')}`);
  return out;
}

/**
 * Overflow under CSS zoom on <html>: scrollWidth is reported in unzoomed
 * pixels, so scale it back by the zoom factor before comparing.
 */
export async function zoomOverflow(page: Page) {
  return page.evaluate(() => {
    const zoom = Number(document.documentElement.style.zoom) || 1;
    // <html> scrollWidth is pinned to the viewport; <body> holds the content.
    return { scroll: document.body.scrollWidth * zoom, inner: window.innerWidth };
  });
}

/** Call inside a describe: reseed around a variant route (see seedVariant). */
export function useVariantSeed(route: AuditRoute) {
  if (!route.noFollows) return;
  test.beforeAll(async ({ browser }) => {
    await seedVariant(browser, true);
  });
  test.afterAll(async ({ browser }) => {
    await seedVariant(browser, false);
  });
}
