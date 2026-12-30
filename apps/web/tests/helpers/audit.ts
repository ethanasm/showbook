import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
  // The root not-found page renders outside the app shell, with its own
  // <main>, brand link and <h1> (Task 2.9).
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
// The spec file the cache was filled for. Both audit specs run in parallel
// mode, so a worker can run other spec files (which reseed its user and
// change every show id) between two audit tests: the cache only holds
// within one file.
let cachedFile: string | null = null;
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
export async function oauthAuthorizeQuery(page: Page): Promise<string> {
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
  // Workers race here in parallel mode: write then rename, so a reader never
  // sees a half-written file.
  const tmp = `${file}.${process.pid}`;
  writeFileSync(tmp, query);
  renameSync(tmp, file);
  return query;
}

async function firstHref(page: Page, path: string, prefix: string): Promise<string> {
  await page.goto(path);
  const link = page.locator(`main a[href^="${prefix}"]`).first();
  await link.waitFor({ state: 'attached' });
  return (await link.getAttribute('href'))!.split('?')[0]!;
}

export async function prepareAudit(browser: Browser): Promise<{ ids: AuditIds; cookies: Cookies }> {
  if (cached && cachedFile === test.info().file) return cached;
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
  // Its last show is older than the 40-act festival's, so it isn't on page 1.
  await page.getByRole('searchbox', { name: 'Filter artists' }).fill('Radiohead');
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

  cachedFile = test.info().file;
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
 * Horizontal overflow, as a list of failure messages (empty = pass). Three
 * checks, because no single scroll width sees everything:
 *
 *   - the page: globals.css sets `overflow-x: hidden` on html and body, so
 *     `documentElement.scrollWidth` is pinned to the viewport; <body> holds
 *     the overflowing content, so take the larger of the two.
 *   - <main>: `.app-shell__content` is `overflow-y: auto; overflow-x: clip`,
 *     so overflow inside it never reaches body. Compare its own scrollWidth
 *     with its clientWidth.
 *   - elements and text: any visible element, or run of text, whose right
 *     edge passes the viewport. This also catches content an
 *     `overflow: hidden` box clips (the cut-off part is gone, not
 *     scrollable). Skipped: anything inside a box that declares
 *     `overflow-x: auto|scroll` and does not scroll vertically (an
 *     intentional horizontal rail; a modal or list that only scrolls
 *     vertically does not count), text and inline elements inside a
 *     `text-overflow: ellipsis` box (truncation by design), and anything
 *     inside a Leaflet map. Only the outermost offender is reported.
 *
 * Works under CSS zoom on <html>: body.scrollWidth is in unzoomed pixels, so
 * it is scaled back by the zoom factor; bounding rects are already on screen.
 */
export async function overflowFailures(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const inner = window.innerWidth;
    const zoom = Number(document.documentElement.style.zoom) || 1;

    const pageScroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth * zoom);
    if (pageScroll > inner) out.push(`page scrollWidth ${Math.round(pageScroll)} > innerWidth ${inner}`);

    for (const main of Array.from(document.querySelectorAll('main'))) {
      if (main.scrollWidth > main.clientWidth + 1) {
        out.push(`<main> scrollWidth ${main.scrollWidth} > clientWidth ${main.clientWidth}`);
      }
    }

    const describe = (el: Element): string => {
      let d = el.tagName.toLowerCase();
      if (el.id) d += `#${el.id}`;
      const testid = el.getAttribute('data-testid');
      if (testid) d += `[data-testid="${testid}"]`;
      const classes = Array.from(el.classList).slice(0, 2);
      if (classes.length) d += `.${classes.join('.')}`;
      if (!testid) {
        // Name the nearest ancestor someone can grep for.
        const owner = el.parentElement?.closest('[data-testid]');
        if (owner) d += ` in [data-testid="${owner.getAttribute('data-testid')}"]`;
        else if (!classes.length && el.parentElement?.closest('[class]')) {
          d += ` in .${el.parentElement.closest('[class]')!.classList[0]}`;
        }
      }
      return d;
    };

    const flagged = new Set<Element>();
    // A real horizontal scroller. Computed overflow-x alone cannot tell:
    // when one axis is auto the other's `visible` computes to auto, so every
    // overflow-y: auto box (a modal, a results list) reports overflowX auto.
    // Pin overflow-y to visible for a moment; if overflow-x was only derived
    // from y it drops back to visible. A box that also scrolls vertically is
    // a two-way scroller, not a rail, and is not excused either.
    const hscroller = new Map<Element, boolean>();
    const isHScroller = (a: Element): boolean => {
      const known = hscroller.get(a);
      if (known !== undefined) return known;
      let result = false;
      const cs = getComputedStyle(a);
      if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') {
        let declared = cs.overflowX;
        const style = (a as HTMLElement).style;
        if (style && cs.overflowY !== 'visible') {
          const prev = style.getPropertyValue('overflow-y');
          const prio = style.getPropertyPriority('overflow-y');
          style.setProperty('overflow-y', 'visible', 'important');
          declared = getComputedStyle(a).overflowX;
          if (prev) style.setProperty('overflow-y', prev, prio);
          else style.removeProperty('overflow-y');
        }
        result = (declared === 'auto' || declared === 'scroll') && a.scrollHeight <= a.clientHeight + 1;
      }
      hscroller.set(a, result);
      return result;
    };
    const REPLACED = new Set(['IMG', 'SVG', 'VIDEO', 'CANVAS', 'IFRAME', 'INPUT', 'OBJECT', 'EMBED']);
    // True when overflow of `subject` (an element, or 'text' for a text run
    // whose host is `start`) is intended or already reported. Walks up from
    // `start` (inclusive): a horizontal scroller, a Leaflet map (its tile
    // pane always runs past the map's clip) or an ancestor already in the
    // report excuses anything; a text-overflow: ellipsis box (single-line
    // truncation by design) excuses only text and inline, non-replaced
    // elements, so a wide block or image inside a truncated line is caught.
    // An aria-hidden picture inside a clipping box is cropped on purpose (the
    // sign-in tickets run off the page); the picture's own box is still checked.
    const excused = (start: Element | null, subject: Element | 'text'): boolean => {
      const inlineSubject =
        subject === 'text' ||
        (getComputedStyle(subject).display === 'inline' && !REPLACED.has(subject.tagName.toUpperCase()));
      let decorative = false;
      for (let a = start; a && a !== document.body; a = a.parentElement) {
        if (flagged.has(a)) return true;
        if (a.classList.contains('leaflet-container')) return true;
        if (isHScroller(a)) return true;
        if (a.getAttribute('aria-hidden') === 'true') decorative = true;
        if (decorative && /^(hidden|clip)$/.test(getComputedStyle(a).overflowX)) return true;
        if (inlineSubject) {
          const cs = getComputedStyle(a);
          if (cs.textOverflow === 'ellipsis' && cs.overflowX !== 'visible') return true;
        }
      }
      return false;
    };
    const offenders: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (r.right <= inner + 1 || r.width === 0 || r.height === 0) continue;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      if (excused(el.parentElement, el)) continue;
      flagged.add(el);
      offenders.push(`${describe(el)} right ${Math.round(r.right)}`);
    }
    // Text that spills out of its element's box (an unbroken word in a
    // narrow heading) leaves the element's own rect inside the viewport, so
    // measure the text itself.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const host = n.parentElement;
      if (!host || !(n.textContent ?? '').trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.right <= inner + 1 || r.width === 0) continue;
      if (!host.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      if (excused(host, 'text')) continue;
      flagged.add(host);
      offenders.push(`text of ${describe(host)} right ${Math.round(r.right)}`);
    }
    if (offenders.length) {
      const shown = offenders.slice(0, 6).join('; ');
      const more = offenders.length > 6 ? ` (+${offenders.length - 6} more)` : '';
      out.push(`past the viewport (${inner}): ${shown}${more}`);
    }
    return out;
  });
}

export async function expectNoHorizontalOverflow(page: Page) {
  expect(await overflowFailures(page), 'horizontal overflow').toEqual([]);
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
 * The three per-width checks, each as a list of failure messages (empty =
 * pass), so a fixme row can excuse one check and leave the others running.
 */
export async function auditChecks(page: Page): Promise<{ overflow: string[]; h1: string[]; zeroWidth: string[] }> {
  const overflow = (await overflowFailures(page)).map((f) => `overflow: ${f}`);
  const hasH1 = await page
    .locator('main h1')
    .first()
    .waitFor({ state: 'visible', timeout: 1500 })
    .then(() => true, () => false);
  const clipped = await zeroWidthTestIds(page);
  return {
    overflow,
    h1: hasH1 ? [] : ['main has no h1'],
    zeroWidth: clipped.length > 0 ? [`zero-width data-testid: ${clipped.join(', ')}`] : [],
  };
}

/** All three checks as one list (empty = pass). */
export async function auditFailures(page: Page): Promise<string[]> {
  const c = await auditChecks(page);
  return [...c.overflow, ...c.h1, ...c.zeroWidth];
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
