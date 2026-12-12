import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { daysFromToday } from './fixture-dates';
import { AUDIT_STUBS, showRow } from './helpers/fixtures';
import { seedSession, type TestSession } from './helpers/session';
import { IPAD_11_LANDSCAPE } from './helpers/viewports';
import {
  PAST_ID,
  PAST_MEDIA,
  PAST_SHOW,
  UPCOMING_SHOW,
} from './show-detail-fixtures';

// README gallery capture (mobile half): iPhone Home and Show detail in dark,
// iPad Shows split view in light. Opt-in: skipped unless
// README_SCREENSHOTS=1, so `pnpm mobile:web:test` never runs it. Run it
// through `pnpm screenshots:readme`, which builds the web bundle, serves it
// on MOBILE_WEB_PORT and converts the PNGs to WebP in docs/screenshots/.
//
// tRPC is mocked: the show-detail fixtures (Passion Pit, Wolf Parade) plus
// a year of Bay Area shows across every kind, so the screens look like a
// well-used account rather than a test fixture.

const RUN = process.env.README_SCREENSHOTS === '1';
const OUT_DIR = process.env.README_SCREENSHOTS_DIR ?? join(__dirname, '.screenshots/readme');

const SESSION: TestSession = {
  token: 'readme-screenshots-token',
  user: { id: 'readme-user', email: 'readme@showbook.dev', name: 'Alex Rivera', image: null },
};

function venue(id: string, name: string, city: string) {
  return {
    id,
    name,
    city,
    stateRegion: 'CA',
    country: 'US',
    latitude: 37.77,
    longitude: -122.42,
    googlePlaceId: null,
    photoUrl: null,
  };
}

const FILLMORE = venue('v-fillmore', 'The Fillmore', 'San Francisco');
const MASONIC = venue('v-masonic', 'The Masonic', 'San Francisco');
const ORPHEUM = venue('v-orpheum', 'Orpheum Theatre', 'San Francisco');
const GGP = venue('v-ggp', 'Golden Gate Park', 'San Francisco');
const FOX = venue('v-fox', 'Fox Theater', 'Oakland');
const GREEK = venue('v-greek', 'The Greek Theatre', 'Berkeley');
const CHASE = venue('v-chase', 'Chase Center', 'San Francisco');
const PIER80 = venue('v-pier80', 'Pier 80', 'San Francisco');

function row(opts: {
  id: string;
  kind: 'concert' | 'theatre' | 'comedy' | 'festival';
  state: 'past' | 'ticketed' | 'watching';
  days: number;
  span?: number;
  names: string[];
  venue: ReturnType<typeof venue>;
  productionName?: string;
  seat?: string | null;
  pricePaid?: string | null;
}) {
  const base = showRow({
    id: opts.id,
    kind: opts.kind,
    state: opts.state,
    date: daysFromToday(opts.days),
    endDate: opts.span ? daysFromToday(opts.days + opts.span) : null,
    productionName: opts.productionName ?? null,
    venue: opts.venue,
    performers: opts.names.map((name, i) => ({ id: `p-${opts.id}-${i}`, name, imageUrl: null })),
  });
  return {
    ...base,
    userId: SESSION.user.id,
    seat: opts.seat ?? null,
    pricePaid: opts.pricePaid ?? null,
  };
}

const SHOWS = [
  row({ id: 'r-jbrekkie', kind: 'concert', state: 'ticketed', days: 9, names: ['Japanese Breakfast', 'Ginger Root'], venue: FILLMORE, seat: 'GA', pricePaid: '65.00' }),
  row({ id: 'r-hamilton', kind: 'theatre', state: 'ticketed', days: 23, names: [], productionName: 'Hamilton', venue: ORPHEUM, seat: 'ORCH · K12', pricePaid: '189.00' }),
  row({ id: 'r-mulaney', kind: 'comedy', state: 'ticketed', days: 38, names: ['John Mulaney'], venue: MASONIC, seat: 'ORCH · F8', pricePaid: '95.00' }),
  { ...UPCOMING_SHOW, userId: SESSION.user.id },
  row({ id: 'r-osl', kind: 'festival', state: 'watching', days: 70, span: 2, names: [], productionName: 'Outside Lands', venue: GGP }),
  row({ id: 'r-bigthief', kind: 'concert', state: 'watching', days: 101, names: ['Big Thief'], venue: FOX }),
  {
    ...row({ id: 'r-phoebe', kind: 'concert', state: 'past', days: -14, names: ['Phoebe Bridgers', 'MUNA'], venue: GREEK, seat: 'Section B, row 4', pricePaid: '85.00' }),
    tourName: 'Reunion Tour',
    notes: 'Warm night, whole lawn singing along to Motion Sickness. MUNA were the best opener of the year.',
    setlists: {
      'p-r-phoebe-0': {
        sections: [
          {
            kind: 'set',
            songs: ['Motion Sickness', 'Garden Song', 'Kyoto', 'Punisher', 'Moon Song', 'Savior Complex', 'Graceland Too', 'Funeral'].map((title) => ({ title })),
          },
          { kind: 'encore', songs: [{ title: 'Scott Street' }, { title: 'I Know the End' }] },
        ],
      },
    },
  },
  row({ id: 'r-aliwong', kind: 'comedy', state: 'past', days: -31, names: ['Ali Wong'], venue: MASONIC, seat: 'MEZZ · C4', pricePaid: '75.00' }),
  row({ id: 'r-wicked', kind: 'theatre', state: 'past', days: -52, names: [], productionName: 'Wicked', venue: ORPHEUM, seat: 'MEZZ · B10', pricePaid: '145.00' }),
  row({ id: 'r-national', kind: 'concert', state: 'past', days: -76, names: ['The National'], venue: FILLMORE, seat: 'GA', pricePaid: '70.00' }),
  { ...PAST_SHOW, userId: SESSION.user.id },
  row({ id: 'r-portola', kind: 'festival', state: 'past', days: -150, span: 1, names: [], productionName: 'Portola', venue: PIER80, seat: 'GA 2-DAY', pricePaid: '249.00' }),
  row({ id: 'r-lcd', kind: 'concert', state: 'past', days: -190, names: ['LCD Soundsystem'], venue: FOX, seat: 'GA', pricePaid: '89.00' }),
  row({ id: 'r-bargatze', kind: 'comedy', state: 'past', days: -230, names: ['Nate Bargatze'], venue: CHASE, seat: 'SEC 104 · R7', pricePaid: '82.00' }),
  row({ id: 'r-mitski', kind: 'concert', state: 'past', days: -300, names: ['Mitski'], venue: GREEK, seat: 'GA', pricePaid: '79.00' }),
  row({ id: 'r-vw', kind: 'concert', state: 'past', days: -420, names: ['Vampire Weekend'], venue: GREEK, seat: 'GA', pricePaid: '72.00' }),
  row({ id: 'r-hadestown', kind: 'theatre', state: 'past', days: -520, names: [], productionName: 'Hadestown', venue: ORPHEUM, seat: 'ORCH · H6', pricePaid: '129.00' }),
  row({ id: 'r-mulaney-old', kind: 'comedy', state: 'past', days: -640, names: ['John Mulaney'], venue: MASONIC, seat: 'MEZZ · A2', pricePaid: '89.00' }),
  row({ id: 'r-osl-old', kind: 'festival', state: 'past', days: -760, span: 2, names: [], productionName: 'Outside Lands', venue: GGP, seat: 'GA 3-DAY', pricePaid: '415.00' }),
];

const STUBS: Record<string, unknown> = {
  ...AUDIT_STUBS,
  'shows.list': SHOWS,
  'preferences.get': {
    preferences: { compactMode: false },
    regions: [{ id: 'region-sf', cityName: 'San Francisco', latitude: 37.77, longitude: -122.42, radiusMiles: 25, active: true }],
    notifications: { email: true, push: false },
    emailDigest: { enabled: true },
  },
  'venues.followed': [FILLMORE, FOX, MASONIC],
  'performers.followed': [{ id: 'p-r-bigthief-0', name: 'Big Thief', imageUrl: null }],
  'media.listForShow': [],
  'setlistIntel.predictedSetlist': { style: 'cold', reason: 'no_corpus' },
};

function inputFor(url: URL, index: number, isBatch: boolean): Record<string, unknown> {
  const raw = url.searchParams.get('input');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, { json?: Record<string, unknown> }>;
    const entry = isBatch ? parsed[String(index)] : (parsed as { json?: Record<string, unknown> });
    return entry?.json ?? {};
  } catch {
    return {};
  }
}

async function mockTrpc(page: Page): Promise<void> {
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedurePath = decodeURIComponent(url.pathname.split('/api/trpc/')[1] ?? '');
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? procedurePath.split(',') : [procedurePath];

    const dataFor = (proc: string, index: number): unknown => {
      const input = inputFor(url, index, isBatch);
      const showId = typeof input.showId === 'string' ? input.showId : null;
      if (proc === 'shows.detail') return SHOWS.find((s) => s.id === showId) ?? null;
      if (proc === 'media.listForShow') return showId === PAST_ID ? PAST_MEDIA : [];
      if (proc in STUBS) return STUBS[proc];
      if (proc.startsWith('discover.')) return { items: [], hasRegions: true, nextCursor: null };
      return null;
    };

    const results = procedures.map((p, i) => ({ result: { data: { json: dataFor(p, i) } } }));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
}

async function open(page: Page, theme: 'light' | 'dark', path: string): Promise<void> {
  await seedSession(page, SESSION);
  await page.addInitScript((t) => {
    window.localStorage.setItem('secureStore::showbook.theme.preference', t);
  }, theme);
  await mockTrpc(page);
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
  const vp = page.viewportSize();
  if (vp) await page.mouse.move(vp.width - 1, vp.height - 1);
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(OUT_DIR, `${name}.png`), animations: 'disabled', caret: 'hide' });
}

test.describe('README screenshots (mobile)', () => {
  test.skip(!RUN, 'set README_SCREENSHOTS=1 to capture');

  test.beforeEach(() => {
    mkdirSync(OUT_DIR, { recursive: true });
  });

  test.describe('iPhone', () => {
    test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark' });

    test('home dark', async ({ page }) => {
      await open(page, 'dark', '/');
      await expect(page.getByTestId('home-next-up')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('get-started-card')).toHaveCount(0);
      await capture(page, 'iphone-home-dark');
    });

    test('show detail dark', async ({ page }) => {
      await open(page, 'dark', `/show/${PAST_ID}`);
      await expect(page.getByText('Passion Pit').first()).toBeVisible({ timeout: 15_000 });
      await capture(page, 'iphone-show-detail-dark');
    });
  });

  test.describe('iPad', () => {
    test.use({ viewport: IPAD_11_LANDSCAPE, deviceScaleFactor: 2, colorScheme: 'light' });

    test('shows split view light', async ({ page }) => {
      await open(page, 'light', '/shows');
      await expect(page.getByText('Select a show')).toBeVisible({ timeout: 15_000 });
      // The tablet list opens on Past; select the most recent show in place.
      await page.getByText('Phoebe Bridgers', { exact: true }).first().click();
      const detail = page.getByTestId('show-detail-tabs-root');
      await expect(detail).toBeVisible({ timeout: 10_000 });
      await expect(detail.getByText('Phoebe Bridgers').first()).toBeVisible();
      // Setlist tab: the Overview's venue mini-map is a blank placeholder in
      // the web bundle (no react-native-maps on web).
      await detail.getByTestId('show-tab-setlist').click();
      await expect(detail.getByText('Motion Sickness').first()).toBeVisible();
      await expect(page.getByText('Select a show')).toHaveCount(0);
      await capture(page, 'ipad-shows-light');
    });
  });
});
