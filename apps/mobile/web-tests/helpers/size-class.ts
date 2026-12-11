import { expect, type Locator, type Page } from '@playwright/test';
import { contentMaxWidth, TAB_BAR_MEDIUM_MAX_WIDTH, tabBarSideInset } from '../../lib/responsive';
import { AUDIT_SESSION, AUDIT_STUBS, IDS } from './fixtures';
import { seedSession, stubTrpc } from './session';
import { sizeClassFor, type AuditViewport } from './viewports';

// Routes and per-viewport checks for size-classes.spec.ts.

/**
 * Column cap from plan §3.2, medium column. `form` and `list` are
 * `contentMaxWidth` (640 / 720); `narrow` is the 480-wide centred column of
 * sign-in, first run, offline and over quota.
 */
export type Cap = 'form' | 'list' | 'narrow';

export const CAP_WIDTH: Record<Cap, number> = {
  form: contentMaxWidth('medium', 'form')!,
  list: contentMaxWidth('medium', 'list')!,
  narrow: 480,
};

export interface SizeClassRoute {
  /** Stable key: used in test titles and the fixme registry. */
  name: string;
  path: string;
  /** Plan §4.2 inventory number. */
  screen: string;
  /** Plan §4.2 Task column: the Phase 4 task that rebuilds the screen. */
  task: string;
  /** Column cap on medium and tablet; omit for screens with none. */
  cap?: Cap;
  /** `tabs`: inside the tab shell. `stack`: pushed over it, or outside it. */
  shell: 'tabs' | 'stack';
  /** Default `signed-in`. `first-run`: signed in, first run not complete. */
  session?: 'signed-in' | 'signed-out' | 'first-run';
  /** Per-route tRPC stubs, over AUDIT_STUBS. */
  stubs?: Record<string, unknown>;
  /** Visible once the screen has rendered its content. */
  ready: (page: Page) => Locator;
  /** Runs after `ready`: switch a client-side view or tab. */
  after?: (page: Page) => Promise<void>;
  /** The screen can't render on Expo Web; names the native dependency. */
  skip?: string;
}

/** `'Task 4.3 (M5)'`: the label the fixme registry and test titles use. */
export const taskLabel = (route: Pick<SizeClassRoute, 'task' | 'screen'>): string =>
  `Task ${route.task} (${route.screen})`;

const text = (re: RegExp) => (page: Page) => page.getByText(re).first();
const testId = (id: string) => (page: Page) => page.getByTestId(id).first();

/** Press a client-side view toggle (SegmentedControl segment, show tab). */
const press = (label: string) => async (page: Page) => {
  await page.getByText(label, { exact: true }).first().click();
  await page.waitForTimeout(300);
};
const showTab = (key: 'setlist' | 'media' | 'notes') => async (page: Page) => {
  // The tab bar renders twice (in the header and as a sticky copy).
  await page.getByTestId(`show-tab-${key}`).first().click();
  await page.waitForTimeout(300);
};

// Every screen M2 to M19 that is a route on Expo Web, one mocked id per
// `[id]` route (fixtures.ts). Overlay-only surfaces (sheets, banners, toasts,
// skeletons, the BrandSplash) are covered through their host routes; the
// rotation case covers one sheet. M4 (calendar, stats) and the show-detail
// tabs are client-state views with no URL, so `after` switches to them.
//
// Shell rule, as the app behaves today: `tabs` routes render the tab shell
// for the class (bottom tabs on phone and medium, the left rail on tablet).
// `stack` routes are pushed over the tabs on the root Stack and render no
// tab bar at any class; if one ever shows, it must be the right one.
export const SIZE_CLASS_ROUTES: SizeClassRoute[] = [
  { name: 'home', path: '/', screen: 'M2', task: '4.1', shell: 'tabs', ready: text(/recently attended/i) },
  {
    name: 'home-get-started',
    path: '/',
    screen: 'M2',
    task: '4.1',
    shell: 'tabs',
    stubs: { 'shows.list': [] },
    ready: text(/Build your\s*showbook/i),
  },
  { name: 'shows', path: '/shows', screen: 'M3', task: '4.2', cap: 'list', shell: 'tabs', ready: testId('show-card-row-0') },
  {
    name: 'shows-calendar',
    path: '/shows',
    screen: 'M4',
    task: '4.2',
    cap: 'form',
    shell: 'tabs',
    ready: testId('show-card-row-0'),
    after: press('Calendar'),
  },
  {
    name: 'shows-stats',
    path: '/shows',
    screen: 'M4',
    task: '4.2',
    cap: 'form',
    shell: 'tabs',
    ready: testId('show-card-row-0'),
    after: async (page) => {
      await press('Past')(page);
      await press('Stats')(page);
    },
  },
  { name: 'show-detail', path: `/show/${IDS.show}`, screen: 'M5', task: '4.3', cap: 'list', shell: 'stack', ready: testId('show-tab-overview') },
  {
    name: 'show-detail-setlist',
    path: `/show/${IDS.show}`,
    screen: 'M5',
    task: '4.3',
    cap: 'list',
    shell: 'stack',
    ready: testId('show-tab-setlist'),
    after: showTab('setlist'),
  },
  {
    name: 'show-detail-media',
    path: `/show/${IDS.show}`,
    screen: 'M5',
    task: '4.3',
    cap: 'list',
    shell: 'stack',
    ready: testId('show-tab-media'),
    after: showTab('media'),
  },
  {
    name: 'show-detail-notes',
    path: `/show/${IDS.show}`,
    screen: 'M5',
    task: '4.3',
    cap: 'list',
    shell: 'stack',
    ready: testId('show-tab-notes'),
    after: showTab('notes'),
  },
  { name: 'show-edit', path: `/show/${IDS.show}/edit`, screen: 'M6', task: '4.3', cap: 'form', shell: 'stack', ready: text(/^Edit show$/i) },
  { name: 'setlist-editor', path: `/show/${IDS.show}/setlist`, screen: 'M7', task: '4.3', cap: 'form', shell: 'stack', ready: text(/Add encore track/i) },
  { name: 'media-upload', path: `/show/${IDS.show}/upload`, screen: 'M8', task: '4.3', cap: 'form', shell: 'stack', ready: text(/Photo library/i) },
  {
    name: 'media-tag',
    path: `/show/${IDS.show}/tag/${IDS.media}`,
    screen: 'M8',
    task: '4.3',
    cap: 'form',
    shell: 'stack',
    ready: text(/Tag performers/i),
  },
  // Full bleed at every class: no cap.
  { name: 'media-viewer', path: `/media/${IDS.media}?showId=${IDS.show}`, screen: 'M8', task: '4.3', shell: 'stack', ready: text(/From the floor/i) },
  { name: 'discover', path: '/discover', screen: 'M9', task: '4.4', cap: 'list', shell: 'tabs', ready: text(/The Midnight/) },
  // react-native-maps is swapped for web-shims/react-native-maps.js, which
  // renders a placeholder `map-view`; the chrome around it is real.
  { name: 'map', path: '/map', screen: 'M10', task: '4.5', shell: 'tabs', ready: testId('map-view') },
  { name: 'add', path: '/add', screen: 'M11', task: '4.6', cap: 'form', shell: 'tabs', ready: text(/support acts/i) },
  { name: 'add-form', path: '/add/form', screen: 'M11', task: '4.6', cap: 'form', shell: 'stack', ready: text(/support acts/i) },
  { name: 'festival-poster', path: '/add/festival-poster', screen: 'M12', task: '4.6', cap: 'form', shell: 'stack', ready: text(/Read a poster, get the lineup/i) },
  { name: 'me', path: '/me', screen: 'M13', task: '4.7', cap: 'form', shell: 'stack', ready: text(/built-in integrations/i) },
  { name: 'regions', path: '/regions', screen: 'M14', task: '4.7', cap: 'form', shell: 'stack', ready: text(/add a region/i) },
  { name: 'integration-gmail', path: '/integrations/gmail', screen: 'M15', task: '4.7', cap: 'form', shell: 'stack', ready: text(/what we store/i) },
  {
    name: 'integration-spotify',
    path: '/integrations/spotify',
    screen: 'M15',
    task: '4.7',
    cap: 'form',
    shell: 'stack',
    ready: text(/Connect Spotify|CONNECT/i),
  },
  {
    name: 'integration-detail',
    path: '/integrations/ticketmaster',
    screen: 'M15',
    task: '4.7',
    cap: 'form',
    shell: 'stack',
    ready: text(/what it powers/i),
  },
  // Venues and Artists lists: cards two up on medium, a split on tablet. The
  // detail screens and Song detail have no cap in plan §3.2.
  { name: 'venues', path: '/venues', screen: 'M16', task: '4.8', shell: 'stack', ready: text(/^Venues$/i) },
  { name: 'venue-detail', path: `/venues/${IDS.venue}`, screen: 'M16', task: '4.8', shell: 'stack', ready: text(/Fox Theater/) },
  { name: 'artists', path: '/artists', screen: 'M16', task: '4.8', shell: 'stack', ready: text(/^Artists$/i) },
  { name: 'artist-detail', path: `/artists/${IDS.performer}`, screen: 'M16', task: '4.8', shell: 'stack', ready: text(/The Midnight/) },
  { name: 'song-detail', path: `/songs/${IDS.song}`, screen: 'M16', task: '4.8', shell: 'stack', ready: text(/Sunset/) },
  { name: 'search', path: '/search', screen: 'M17', task: '4.8', cap: 'form', shell: 'stack', ready: text(/Search everything/i) },
  { name: 'signin', path: '/signin', screen: 'M18', task: '4.9', cap: 'narrow', shell: 'stack', session: 'signed-out', ready: text(/Sign in with Google/i) },
  ...(['welcome', 'location', 'notifications', 'region', 'gmail'] as const).map(
    (step): SizeClassRoute => ({
      name: `first-run-${step}`,
      path: `/first-run/${step}`,
      screen: 'M18',
      task: '4.9',
      cap: 'narrow',
      shell: 'stack',
      session: 'first-run',
      // Welcome has no step eyebrow; every later step reads "STEP n OF m".
      ready: step === 'welcome' ? text(/Set up showbook/i) : text(/STEP \d OF \d/i),
    }),
  ),
  { name: 'offline', path: '/_offline', screen: 'M19', task: '4.9', cap: 'narrow', shell: 'stack', ready: text(/You’re offline/i) },
  { name: 'over-quota', path: '/over-quota', screen: 'M19', task: '4.9', cap: 'narrow', shell: 'stack', ready: text(/Storage full/i) },
];

/** Seed the route's session and stubs, load it and wait for its content. */
export async function openRoute(
  page: Page,
  route: Pick<SizeClassRoute, 'path' | 'session' | 'stubs' | 'ready' | 'after'>,
): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  const session = route.session ?? 'signed-in';
  if (session !== 'signed-out') {
    await seedSession(page, AUDIT_SESSION, { firstRunComplete: session === 'signed-in' });
  }
  await stubTrpc(page, { ...AUDIT_STUBS, ...route.stubs });
  await page.goto(route.path);
  await expect(route.ready(page), `${route.path} renders its content`).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText('Something went wrong'), 'no error boundary').toHaveCount(0);
  if (route.after) await route.after(page);
  // Let layout settle (fonts, a Reanimated entry, a re-measure on resize).
  await page.waitForTimeout(400);
  return pageErrors;
}

type Box = { x: number; y: number; width: number; height: number };

/** The tab shell's Home and Discover cells, or null when no shell is visible. */
async function shellTabs(page: Page): Promise<{ home: Box; discover: Box } | null> {
  const list = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: 'Home' }) });
  const visible = (await list.count()) > 0 && (await list.first().isVisible());
  if (!visible) return null;
  const home = await list.first().getByRole('tab', { name: 'Home' }).first().boundingBox();
  const discover = await list.first().getByRole('tab', { name: 'Discover' }).first().boundingBox();
  if (!home || !discover) return null;
  return { home, discover };
}

/**
 * The tab shell matches the class (plan §3.2, M1): bottom tabs on phone and
 * medium, with the cells inside the centred 560 cap on medium; the left
 * rail on tablet. `tabs` routes must show it; `stack` routes show none, or
 * the right one.
 */
export async function shellFailures(
  page: Page,
  route: Pick<SizeClassRoute, 'shell'>,
  viewport: AuditViewport,
): Promise<string[]> {
  const cls = sizeClassFor(viewport.width);
  const tabs = await shellTabs(page);
  if (!tabs) return route.shell === 'tabs' ? [`${cls}: no tab shell`] : [];
  const out: string[] = [];
  const { home, discover } = tabs;
  if (cls === 'tablet') {
    if (home.x >= 120 || discover.x >= 120) out.push(`tablet: tabs not in a left rail (Home x ${Math.round(home.x)})`);
    if (discover.y <= home.y + 40) out.push('tablet: rail tabs are not stacked');
    return out;
  }
  if (home.y < viewport.height - 110 || Math.abs(home.y - discover.y) > 4) {
    out.push(`${cls}: tabs are not one bottom row (Home y ${Math.round(home.y)})`);
  }
  if (cls === 'medium') {
    const inset = tabBarSideInset('medium', viewport.width);
    const right = viewport.width - inset;
    if (home.x < inset - 1 || discover.x + discover.width > right + 1) {
      out.push(
        `medium: tab cells outside the centred ${TAB_BAR_MEDIUM_MAX_WIDTH} cap [${inset}, ${right}] ` +
          `(Home x ${Math.round(home.x)}, Discover right ${Math.round(discover.x + discover.width)})`,
      );
    }
  }
  return out;
}

/**
 * On medium and tablet a capped route's main column is a ContentColumn
 * (`testID="content-column"`) no wider than its cap. A capped route with no
 * content-column fails: that is the screen not converted yet, not a pass.
 */
export async function columnFailures(
  page: Page,
  route: Pick<SizeClassRoute, 'cap'>,
  viewport: AuditViewport,
): Promise<string[]> {
  if (!route.cap || sizeClassFor(viewport.width) === 'phone') return [];
  const cap = CAP_WIDTH[route.cap];
  const widths = await page
    .getByTestId('content-column')
    .evaluateAll((els) =>
      els
        .filter((el) => el.checkVisibility())
        .map((el) => Math.round(el.getBoundingClientRect().width)),
    );
  if (widths.length === 0) return [`no content-column on a ${route.cap}-capped (${cap}) route`];
  const wide = widths.filter((w) => w > cap + 1);
  return wide.length ? [`content-column ${wide.join(', ')} wide, cap ${cap}`] : [];
}
