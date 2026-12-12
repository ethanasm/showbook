import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

// README gallery capture (web half). Opt-in: skipped unless
// README_SCREENSHOTS=1, so CI and normal e2e runs never execute it. Run it
// through `pnpm screenshots:readme`, which prepares the e2e DB, runs this
// against a production build on port 3003, runs the mobile half and
// converts the PNGs to WebP in docs/screenshots/.
//
// Data is fixture-only: the shared /api/test/seed user, plus a year of
// recent past shows (added below through shows.create). The seed's past
// shows stop in early 2025, which leaves Home's "this year" stats and the
// Stats chart nearly empty.

const RUN = process.env.README_SCREENSHOTS === '1';
const OUT_DIR =
  process.env.README_SCREENSHOTS_DIR ??
  path.join(__dirname, '../test-results/readme-screenshots');

// The unworked seed user ("Test User"), so the avatar doesn't read "W0".
const SEED_EMAIL = 'test@showbook.dev';

// Dev overlays, focus rings, the caret and toasts have no place in a
// README image.
const HIDE_CHROME = `
  [data-nextjs-toast],
  [data-nextjs-dev-tools-button],
  [data-nextjs-dev-tools-menu],
  nextjs-portal,
  [data-sonner-toaster] { display: none !important; }
  * { caret-color: transparent !important; }
  *:focus, *:focus-visible { outline: none !important; }
`;

function fromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function set(...songs: string[]) {
  return { sections: [{ kind: 'set' as const, songs: songs.map((title) => ({ title })) }] };
}

const NYC = { city: 'New York', stateRegion: 'NY', country: 'US' };

// Recent past shows across every kind. Concert headliners carry an inline
// setlist, which also keeps shows.create from trying a setlist.fm lookup.
const RECENT_SHOWS = [
  {
    kind: 'concert',
    headliner: {
      name: 'Fontaines D.C.',
      setlist: set('Romance', 'Jackie Down the Line', 'Big Shot', 'Boys in the Better Land', 'Favourite', 'Starburster'),
    },
    performers: [{ name: 'Been Stellar', role: 'support', sortOrder: 1 }],
    venue: { name: 'Brooklyn Steel', city: 'Brooklyn', stateRegion: 'NY', country: 'US' },
    date: fromNow(-12),
    seat: 'GA',
    pricePaid: '68.00',
  },
  {
    kind: 'comedy',
    headliner: { name: 'Sam Morril' },
    venue: { name: 'The Comedy Cellar', ...NYC },
    date: fromNow(-26),
    pricePaid: '30.00',
  },
  {
    kind: 'theatre',
    headliner: { name: 'Hadestown' },
    productionName: 'Hadestown',
    venue: { name: 'Walter Kerr Theatre', ...NYC, lat: 40.7598, lng: -73.9867 },
    date: fromNow(-41),
    seat: 'ORCH · M9',
    pricePaid: '189.00',
  },
  {
    kind: 'concert',
    headliner: {
      name: 'Mitski',
      setlist: set('Bug Like an Angel', 'Everyone', 'Washing Machine Heart', 'My Love Mine All Mine', 'Nobody', 'Two Slow Dancers'),
    },
    venue: { name: 'Radio City Music Hall', ...NYC },
    date: fromNow(-58),
    seat: 'MEZZ · D4',
    pricePaid: '140.00',
  },
  {
    kind: 'festival',
    headliner: { name: 'Governors Ball' },
    productionName: 'Governors Ball',
    performers: [
      { name: 'Olivia Rodrigo', role: 'headliner', sortOrder: 0 },
      { name: 'Hozier', role: 'support', sortOrder: 1 },
      { name: 'Wet Leg', role: 'support', sortOrder: 2 },
    ],
    venue: { name: 'Flushing Meadows Corona Park', ...NYC, lat: 40.7397, lng: -73.8408 },
    date: fromNow(-97),
    endDate: fromNow(-95),
    seat: 'GA 3-DAY',
    pricePaid: '375.00',
  },
  {
    kind: 'concert',
    headliner: {
      name: 'Vampire Weekend',
      setlist: set('Ice Cream Piano', 'Holiday', 'Cape Cod Kwassa Kwassa', 'Harmony Hall', 'This Life', 'A-Punk'),
    },
    venue: { name: 'Madison Square Garden', ...NYC },
    date: fromNow(-132),
    seat: 'SEC 112 · R9',
    pricePaid: '160.00',
  },
  {
    kind: 'comedy',
    headliner: { name: 'Nate Bargatze' },
    venue: { name: 'Radio City Music Hall', ...NYC },
    date: fromNow(-170),
    seat: 'ORCH · P11',
    pricePaid: '95.00',
  },
  {
    kind: 'concert',
    headliner: {
      name: 'Wednesday',
      setlist: set('Got Shocked', 'Bull Believer', 'Chosen to Deserve', 'Quarry', 'Elderberry Wine'),
    },
    venue: { name: 'Irving Plaza', ...NYC },
    date: fromNow(-205),
    seat: 'GA',
    pricePaid: '35.00',
  },
  {
    kind: 'theatre',
    headliner: { name: 'Oh, Mary!' },
    productionName: 'Oh, Mary!',
    venue: { name: 'Lyceum Theatre', ...NYC, lat: 40.7574, lng: -73.9843 },
    date: fromNow(-240),
    seat: 'ORCH · F7',
    pricePaid: '159.00',
  },
  {
    kind: 'concert',
    headliner: {
      name: 'Khruangbin',
      setlist: set('Maria También', 'Time (You and I)', "So We Won't Forget", 'White Gloves', 'People Everywhere'),
    },
    venue: { name: 'The Beacon Theatre', ...NYC },
    date: fromNow(-275),
    seat: 'LOGE · B3',
    pricePaid: '110.00',
  },
  {
    kind: 'comedy',
    headliner: { name: 'Atsuko Okatsuka' },
    venue: { name: 'The Comedy Cellar', ...NYC },
    date: fromNow(-305),
    pricePaid: '28.00',
  },
  {
    kind: 'concert',
    headliner: {
      name: 'LCD Soundsystem',
      setlist: set('Oh Baby', 'I Can Change', 'Tribulations', "New York, I Love You but You're Bringing Me Down", 'All My Friends'),
    },
    venue: { name: 'Brooklyn Steel', city: 'Brooklyn', stateRegion: 'NY', country: 'US' },
    date: fromNow(-330),
    seat: 'GA',
    pricePaid: '85.00',
  },
];

async function trpcMutation(request: APIRequestContext, proc: string, input: unknown) {
  const res = await request.post(`/api/trpc/${proc}`, { data: { json: input } });
  expect(res.ok(), `${proc} failed (${res.status()}): ${await res.text()}`).toBeTruthy();
}

async function login(page: Page) {
  await page.goto(`/api/test/login?email=${encodeURIComponent(SEED_EMAIL)}`);
  await page.waitForURL('**/home');
}

test.describe('README screenshots (web)', () => {
  test.skip(!RUN, 'set README_SCREENSHOTS=1 to capture');
  test.describe.configure({ mode: 'serial' });
  // 2x so text stays sharp on high-density screens, like the mobile captures.
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

  test.beforeAll(async ({ browser }, testInfo) => {
    if (testInfo.project.name !== 'desktop-dark') return;
    mkdirSync(OUT_DIR, { recursive: true });
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    const page = await context.newPage();
    // Unworked seed: resets the default user's shows, follows and regions.
    const seed = await page.request.get('/api/test/seed');
    expect(seed.ok(), `seed failed: ${seed.status()}`).toBeTruthy();
    await login(page);
    const clientToday = fromNow(0);
    for (const show of RECENT_SHOWS) {
      await trpcMutation(page.request, 'shows.create', { ...show, clientToday });
    }
    await context.close();
  });

  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-dark', 'desktop project only');
  });

  async function openAs(page: Page, theme: 'dark' | 'light', route: string) {
    await login(page);
    // The server-side preference wins over localStorage (PrefsServerSync),
    // so set both before the first render of the captured page.
    await trpcMutation(page.request, 'preferences.update', { theme });
    await page.addInitScript((t) => {
      window.localStorage.setItem('showbook-theme', t);
    }, theme);
    await page.goto(route);
  }

  async function capture(page: Page, name: string) {
    await page.addStyleTag({ content: HIDE_CHROME });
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
    // Park the pointer in a corner so no hover state is captured.
    await page.mouse.move(1439, 899);
    await page.waitForTimeout(600);
    await page.screenshot({
      path: path.join(OUT_DIR, `${name}.png`),
      animations: 'disabled',
      caret: 'hide',
    });
  }

  test('web home dark', async ({ page }) => {
    await openAs(page, 'dark', '/home');
    await expect(page.getByTestId('home-dashboard')).toBeVisible({ timeout: 20_000 });
    await capture(page, 'web-home-dark');
  });

  test('web shows light', async ({ page }) => {
    // The Stats view of the logbook: the busiest single screen on the web.
    await openAs(page, 'light', '/shows?view=past');
    await expect(page.getByText('Fontaines D.C.').first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Stats', exact: true }).click();
    await expect(page.getByText(/Shows by month/)).toBeVisible();
    await capture(page, 'web-shows-light');
  });

  test('web show detail dark', async ({ page }) => {
    await login(page);
    const res = await page.request.get(
      `/api/test/show-id?headliner=Radiohead&venueName=${encodeURIComponent('Madison Square Garden')}&state=past`,
    );
    const { id } = (await res.json()) as { id: string | null };
    expect(id, 'seeded Radiohead show id').toBeTruthy();
    await openAs(page, 'dark', `/shows/${id}`);
    await expect(page.getByRole('heading', { name: 'Radiohead' }).first()).toBeVisible({ timeout: 20_000 });
    await capture(page, 'web-show-detail-dark');
  });
});
