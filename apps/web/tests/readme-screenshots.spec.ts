import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import postgres from 'postgres';
import photos from './readme-screenshots/photos.json';
import {
  ANNOUNCEMENTS,
  FOLLOWED_ARTISTS,
  FOLLOWED_VENUES,
  PAST,
  TONIGHT,
  TONIGHT_NOW,
  TONIGHT_PLAN,
  UPCOMING,
  USER,
  VENUES,
  commonsThumbUrl,
  commonsUrl,
  fromNow,
  mitskiCorpus,
} from './readme-screenshots/data';

// README gallery capture (web half). Opt-in: skipped unless
// README_SCREENSHOTS=1, so CI and normal e2e runs never execute it. Run it
// through `pnpm screenshots:readme`, which resets showbook_e2e, starts one
// `next dev` server for both halves, runs this spec and the mobile spec,
// and converts the PNGs to WebP in docs/screenshots/.
//
// The account is built the way a user would build it: shows go in through
// shows.create (artist photos and MusicBrainz ids ride along, as they do
// from Ticketmaster / Wikidata search), and crowd photos go up through the
// real media upload flow. What a user can't create from the UI (venue
// photos, follows, setlist.fm history for the predicted setlist, and
// announcements, which come from the nightly ingest) is written straight to
// the database. Every photo is a Wikimedia Commons file; see
// docs/screenshots/CREDITS.md.

const RUN = process.env.README_SCREENSHOTS === '1';
const OUT_DIR =
  process.env.README_SCREENSHOTS_DIR ??
  path.join(__dirname, '../test-results/readme-screenshots');
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e';
// Wikimedia asks automated clients to identify themselves.
const COMMONS_UA = 'showbook-readme-screenshots/1.0 (https://github.com/ethanasm/showbook)';

// sharp comes with Next.js; it isn't a direct dependency.
const sharp = createRequire(path.join(__dirname, '../package.json'))('sharp') as (input: Buffer) => import('sharp').Sharp;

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

async function trpcMutation<T = unknown>(request: APIRequestContext, proc: string, input: unknown): Promise<T> {
  const post = () => request.post(`/api/trpc/${proc}`, { data: { json: input } });
  // next dev compiles a route on its first request and can drop that
  // connection; one retry covers it.
  const res = await post().catch((err: Error) => {
    if (!/ECONNRESET|socket hang up/.test(err.message)) throw err;
    return post();
  });
  expect(res.ok(), `${proc} failed (${res.status()}): ${await res.text()}`).toBeTruthy();
  const body = (await res.json()) as { result: { data: { json: T } } };
  return body.result.data.json;
}

// `spotify=0`: signed in without Spotify, as nearly every real account is, so
// the gallery shows Apple Music.
async function login(page: Page) {
  await page.goto(
    `/api/test/login?email=${encodeURIComponent(USER.email)}&name=${encodeURIComponent(USER.name)}&spotify=0`,
  );
  await page.waitForURL('**/home');
}

// Each photo is downloaded once per run, as a 960px thumbnail, and served
// from disk from then on: Wikimedia rate-limits clients that keep asking for
// the same files, and a capture shouldn't depend on Commons being quick.
// README_PHOTOS_DIR keeps them between runs.
const PHOTO_DIR = path.resolve(process.env.README_PHOTOS_DIR ?? path.join(OUT_DIR, 'photos'));
const photoDownloads = new Map<string, Promise<string>>();

function cachedPhoto(file: string): Promise<string> {
  let download = photoDownloads.get(file);
  if (!download) {
    download = downloadPhoto(file);
    photoDownloads.set(file, download);
  }
  return download;
}

async function downloadPhoto(file: string): Promise<string> {
  mkdirSync(PHOTO_DIR, { recursive: true });
  const ext = path.extname(file).toLowerCase() || '.jpg';
  const dest = path.join(PHOTO_DIR, createHash('sha1').update(file).digest('hex') + ext);
  if (existsSync(dest)) return dest;
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(commonsThumbUrl(file, 960), { headers: { 'User-Agent': COMMONS_UA } });
    if (res.ok) {
      writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      return dest;
    }
    if (res.status !== 429 || attempt >= 5) throw new Error(`Commons ${res.status} for ${file}`);
    await new Promise((resolve) => setTimeout(resolve, 5000 * (attempt + 1)));
  }
}

async function fetchCommons(file: string): Promise<Buffer> {
  return readFileSync(await cachedPhoto(file));
}

// Mirrors the web uploader (components/media/uploadHelpers.ts): three WebP
// variants, then PUT each to its upload URL and complete the asset.
async function uploadPhoto(request: APIRequestContext, showId: string, performerId: string, file: string) {
  const source = await fetchCommons(file);
  const sizes = [
    { name: 'thumb', max: 260, quality: 78 },
    { name: 'card', max: 760, quality: 82 },
    { name: 'full', max: 1600, quality: 86 },
  ];
  const variants = await Promise.all(
    sizes.map(async (s) => {
      const { data, info } = await sharp(source)
        .rotate()
        .resize({ width: s.max, height: s.max, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: s.quality })
        .toBuffer({ resolveWithObject: true });
      return { name: s.name, data, width: info.width, height: info.height };
    }),
  );
  const full = variants[2]!;
  const stored = variants.reduce((n, v) => n + v.data.length, 0);
  const intent = await trpcMutation<{ assetId: string; targets: { name: string; uploadUrl: string }[] }>(
    request,
    'media.createUploadIntent',
    {
      showId,
      mediaType: 'photo',
      mimeType: 'image/webp',
      sourceBytes: source.length,
      storedBytes: stored,
      width: full.width,
      height: full.height,
      performerIds: [performerId],
      variants: variants.map((v) => ({
        name: v.name,
        mimeType: 'image/webp',
        bytes: v.data.length,
        width: v.width,
        height: v.height,
      })),
    },
  );
  for (const target of intent.targets) {
    const variant = variants.find((v) => v.name === target.name)!;
    const res = await request.put(target.uploadUrl, {
      data: variant.data,
      headers: { 'Content-Type': 'image/webp' },
    });
    expect(res.ok(), `upload ${target.name} failed (${res.status()})`).toBeTruthy();
  }
  await trpcMutation(request, 'media.completeUpload', { assetId: intent.assetId });
}

async function seed(page: Page) {
  const sql = postgres(DATABASE_URL, { max: 2 });
  try {
    // The deletes below are global, so refuse anything but the e2e database
    // (a stale E2E_DATABASE_URL export could point at dev).
    const [{ db }] = await sql<{ db: string }[]>`SELECT current_database() AS db`;
    const expected = process.env.TEST_DATABASE_NAME ?? 'showbook_e2e';
    if (db !== expected) throw new Error(`Refusing to seed ${db}; expected ${expected}`);

    // Re-runnable: the user cascade drops shows, follows, regions and media;
    // the rest of this run's rows are removed explicitly.
    await sql`DELETE FROM users WHERE email = ${USER.email}`;
    await sql`DELETE FROM show_announcement_links`;
    await sql`DELETE FROM announcements`;
    await sql`DELETE FROM tour_setlists WHERE setlistfm_id LIKE 'readme-%'`;

    // Venues go in first, already carrying coordinates, a Place ID and a
    // photo, so shows.create matches them by name and city instead of
    // geocoding: with the Google key blanked that falls back to the public
    // Nominatim API, which throttles repeat runs.
    const venuePhotos: Record<string, string> = photos.venues;
    await sql`
      DELETE FROM venues v
      WHERE v.name IN ${sql(Object.keys(VENUES))}
        AND NOT EXISTS (SELECT 1 FROM shows s WHERE s.venue_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM user_venue_follows f WHERE f.venue_id = v.id)
    `;
    for (const [name, v] of Object.entries(VENUES)) {
      const photo = venuePhotos[name] ? commonsUrl(venuePhotos[name]) : null;
      await sql`
        INSERT INTO venues (name, city, state_region, country, latitude, longitude, google_place_id, photo_url)
        VALUES (${name}, ${v.city}, 'NY', 'US', ${v.lat}, ${v.lng}, ${'readme-' + name}, ${photo})
      `;
    }

    await login(page);
    const clientToday = fromNow(0);
    for (const show of [...PAST, ...UPCOMING]) {
      await trpcMutation(page.request, 'shows.create', { ...show, clientToday });
    }

    const [user] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${USER.email}`;
    const userId = user!.id;

    // Drop the placeholder Place IDs so the venue-photo proxy serves
    // photo_url rather than asking Google Places.
    await sql`UPDATE venues SET google_place_id = NULL WHERE google_place_id LIKE 'readme-%'`;

    const venueIds = new Map(
      (await sql<{ id: string; name: string }[]>`SELECT id, name FROM venues`).map((v) => [v.name, v.id]),
    );
    const performerIds = new Map(
      (await sql<{ id: string; name: string }[]>`SELECT id, name FROM performers`).map((p) => [p.name, p.id]),
    );
    const performerId = (name: string) => {
      const id = performerIds.get(name);
      if (!id) throw new Error(`performer ${name} was not created`);
      return id;
    };

    const venueId = (name: string) => {
      const id = venueIds.get(name);
      if (!id) throw new Error(`venue ${name} was not created`);
      return id;
    };

    for (const name of FOLLOWED_VENUES) {
      await sql`INSERT INTO user_venue_follows (user_id, venue_id) VALUES (${userId}, ${venueId(name)})`;
    }
    for (const name of FOLLOWED_ARTISTS) {
      await sql`INSERT INTO user_performer_follows (user_id, performer_id) VALUES (${userId}, ${performerId(name)})`;
    }
    await sql`
      INSERT INTO user_regions (user_id, city_name, latitude, longitude, radius_miles, active)
      VALUES (${userId}, 'New York', 40.7128, -74.006, 25, true)
    `;

    // Recent Mitski setlists from setlist.fm drive the predicted setlist.
    const mitski = performerId('Mitski');
    for (const [i, night] of mitskiCorpus().entries()) {
      await sql`
        INSERT INTO tour_setlists
          (performer_id, tour_id, tour_name, performance_date, venue_name_raw, city, country_code, setlistfm_id, setlist, song_count)
        VALUES (
          ${mitski}, 'mitski__the-land-is-inhospitable-tour', 'The Land Is Inhospitable Tour',
          ${night.date}, ${night.venue}, ${night.city}, 'US', ${`readme-mitski-${i}`},
          ${sql.json({
            sections: [
              { kind: 'set', songs: night.songs.map((title) => ({ title })) },
              { kind: 'encore', songs: night.encore.map((title) => ({ title })) },
            ],
          })},
          ${night.songs.length + night.encore.length}
        )
      `;
    }

    for (const a of ANNOUNCEMENTS) {
      const headlinerId = performerIds.get(a.headliner) ?? null;
      await sql`
        INSERT INTO announcements
          (venue_id, kind, headliner, headliner_performer_id, support, production_name, show_date,
           run_start_date, run_end_date, on_sale_date, on_sale_status, source, discovered_at)
        VALUES (
          ${venueId(a.venue)}, ${a.kind}, ${a.headliner}, ${headlinerId}, ${a.support ?? null},
          ${a.productionName ?? null}, ${fromNow(a.days)},
          ${a.runEndDays ? fromNow(a.days) : null}, ${a.runEndDays ? fromNow(a.runEndDays) : null},
          ${a.onSaleInDays ? new Date(Date.now() + a.onSaleInDays * 86_400_000) : null},
          ${a.status}, 'ticketmaster', now() - interval '1 day'
        )
      `;
    }

    // Crowd photos from the night, uploaded like the web uploader does.
    for (const [headliner, files] of Object.entries(photos.media)) {
      const [show] = await sql<{ id: string }[]>`
        SELECT s.id FROM shows s
        JOIN show_performers sp ON sp.show_id = s.id
        JOIN performers p ON p.id = sp.performer_id
        WHERE s.user_id = ${userId} AND p.name = ${headliner} AND s.state = 'past' AND s.kind = 'concert'
        ORDER BY s.date DESC LIMIT 1
      `;
      for (const file of files) {
        await uploadPhoto(page.request, show!.id, performerId(headliner), file);
      }
    }
  } finally {
    await sql.end();
  }
}

// What the browser asks for when it shows a photo, mapped to the cached
// file: the image-proxy routes for venues, performers and show covers, and
// the stored Commons URL that next/image is asked to optimize.
async function photoRoutes(): Promise<Record<string, string>> {
  const sql = postgres(DATABASE_URL, { max: 1 });
  const routes: Record<string, string> = {};
  try {
    for (const p of await sql<{ id: string; name: string }[]>`SELECT id, name FROM performers`) {
      const entry = photos.performers[p.name as keyof typeof photos.performers];
      if (!entry) continue;
      const local = await cachedPhoto(entry.file);
      routes[`/api/performer-photo/${p.id}`] = local;
      routes[commonsUrl(entry.file)] = local;
    }
    for (const v of await sql<{ id: string; name: string }[]>`SELECT id, name FROM venues`) {
      const file = photos.venues[v.name as keyof typeof photos.venues];
      if (!file) continue;
      const local = await cachedPhoto(file);
      routes[`/api/venue-photo/${v.id}`] = local;
      routes[commonsUrl(file)] = local;
    }
    const covers = new Map(Object.values(photos.covers).map((file) => [commonsUrl(file), file]));
    for (const show of await sql<{ id: string; cover: string | null }[]>`
      SELECT s.id, s.cover_image_url AS cover FROM shows s JOIN users u ON u.id = s.user_id
      WHERE u.email = ${USER.email}
    `) {
      const file = show.cover ? covers.get(show.cover) : undefined;
      if (!file) continue;
      const local = await cachedPhoto(file);
      routes[`/api/show-cover/${show.id}`] = local;
      routes[commonsUrl(file)] = local;
    }
  } finally {
    await sql.end();
  }
  return routes;
}

async function showId(headliner: string, state: 'past' | 'upcoming'): Promise<string> {
  const sql = postgres(DATABASE_URL, { max: 1 });
  try {
    const rows = await sql<{ id: string }[]>`
      SELECT s.id FROM shows s
      JOIN users u ON u.id = s.user_id
      JOIN show_performers sp ON sp.show_id = s.id
      JOIN performers p ON p.id = sp.performer_id
      WHERE u.email = ${USER.email} AND p.name = ${headliner}
        AND ${state === 'past' ? sql`s.state = 'past'` : sql`s.state <> 'past'`}
      ORDER BY s.date DESC LIMIT 1
    `;
    expect(rows[0], `${state} ${headliner} show`).toBeTruthy();
    return rows[0]!.id;
  } finally {
    await sql.end();
  }
}

test.describe('README screenshots (web)', () => {
  test.skip(!RUN, 'set README_SCREENSHOTS=1 to capture');
  test.describe.configure({ mode: 'serial' });
  // GitHub shows these about 860px wide, so a small desktop window keeps the
  // text readable. 2x for high-density screens, like the mobile captures.
  test.use({ viewport: { width: 1180, height: 740 }, deviceScaleFactor: 2 });

  test.beforeAll(async ({ browser }, testInfo) => {
    if (testInfo.project.name !== 'desktop-dark') return;
    test.setTimeout(600_000);
    mkdirSync(OUT_DIR, { recursive: true });
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      ignoreHTTPSErrors: true,
    });
    await seed(await context.newPage());
    await context.close();
    // The mobile half reads the same account through this server and needs
    // to know which shows to open and where the photos are.
    writeFileSync(
      path.join(OUT_DIR, 'readme-fixture.json'),
      JSON.stringify({
        ids: {
          fontainesPast: await showId('Fontaines D.C.', 'past'),
          mitskiUpcoming: await showId('Mitski', 'upcoming'),
        },
        photos: await photoRoutes(),
      }),
    );
  });

  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-dark', 'desktop project only');
  });

  let routes: Record<string, string> | null = null;
  const routed = new WeakSet<Page>();

  // Answer photo requests from the run's cache (see cachedPhoto).
  async function servePhotosLocally(page: Page) {
    if (routed.has(page)) return;
    routed.add(page);
    routes ??= await photoRoutes();
    const map = routes;
    await page.route(/\/(api\/(performer-photo|venue-photo|show-cover)\/|_next\/image\?)/, async (route) => {
      const url = new URL(route.request().url());
      const key = url.pathname === '/_next/image' ? (url.searchParams.get('url') ?? '') : url.pathname;
      const local = map[key];
      if (!local) return route.continue();
      await route.fulfill({ path: local });
    });
  }

  async function openAs(page: Page, theme: 'dark' | 'light', route: string) {
    await servePhotosLocally(page);
    await login(page);
    // The server-side preference wins over localStorage (PrefsServerSync),
    // so set both before the first render of the captured page.
    await trpcMutation(page.request, 'preferences.update', { theme });
    await page.addInitScript((t) => {
      window.localStorage.setItem('showbook-theme', t);
    }, theme);
    await page.goto(route);
  }

  // Photos the page failed to show: broken <img>s, plus RemoteImage
  // monograms, which is what a failed fetch turns into.
  async function missingPhotos(page: Page): Promise<string[]> {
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
    await page.waitForTimeout(500);
    return page.evaluate(() => {
      const visible = (el: Element) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
      };
      const broken = Array.from(document.images)
        .filter((img) => visible(img) && img.naturalWidth === 0)
        .map((img) => img.currentSrc || img.src);
      const monograms = Array.from(document.querySelectorAll('.monogram-fallback'))
        .filter(visible)
        .map((el) => `monogram ${el.textContent}`);
      return [...broken, ...monograms];
    });
  }

  // next/image or a slow first compile can leave a photo unloaded, so a
  // screen whose photos didn't all arrive is opened again from scratch,
  // up to four attempts in all.
  // `topAt` scrolls that element to the top of the screen once the photos are
  // in, when the page is at full height.
  async function shoot(page: Page, name: string, open: () => Promise<void>, topAt?: Locator) {
    let missing: string[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await open();
      await page.addStyleTag({ content: HIDE_CHROME });
      missing = await missingPhotos(page);
      if (missing.length === 0) break;
      await page.waitForTimeout(3000);
    }
    expect(missing, 'photos missing from the page').toEqual([]);
    // The app shell scrolls its content element, not the window.
    if (topAt) {
      await topAt.evaluate((el) => {
        const main = document.getElementById('main-content')!;
        const top = el.getBoundingClientRect().top - main.getBoundingClientRect().top;
        main.scrollBy({ top: top - 20, behavior: 'instant' });
      });
    }
    // Park the pointer in a corner so no hover state is captured.
    await page.mouse.move(1179, 739);
    await page.waitForTimeout(800);
    await page.screenshot({
      path: path.join(OUT_DIR, `${name}.png`),
      animations: 'disabled',
      caret: 'hide',
    });
  }

  async function openTab(page: Page, name: RegExp) {
    await page.getByRole('tab', { name }).or(page.getByRole('button', { name })).first().click();
  }

  test('sign in', async ({ page }) => {
    // Its artwork is laid out for a full-size window and animates in.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await shoot(page, 'web-signin', async () => {
      await page.goto('/');
      await expect(page.getByRole('button', { name: /Try the demo/ })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('button', { name: /Apple/ })).toBeVisible();
    });
  });

  test('home', async ({ page }) => {
    await shoot(page, 'web-home-dark', async () => {
      await openAs(page, 'dark', '/home');
      await expect(page.getByTestId('home-dashboard')).toBeVisible({ timeout: 20_000 });
    });
  });

  test('show media', async ({ page }) => {
    const id = await showId('Fontaines D.C.', 'past');
    await shoot(page, 'web-show-media-dark', async () => {
      await openAs(page, 'dark', `/shows/${id}`);
      await expect(page.getByRole('heading', { name: 'Fontaines D.C.' }).first()).toBeVisible({ timeout: 20_000 });
      await openTab(page, /^Media/);
      await expect(page.locator('img[src*="media-uploads"]').first()).toBeVisible({ timeout: 20_000 });
      // Keep the tabs in frame but give the photo grid the rest of the screen.
    }, page.getByRole('tab', { name: /^Media/ }));
  });

  // The show exists only for this picture: on any other screen it would take
  // Mitski's place as the next one. The browser's clock is set to early
  // evening, so the countdown doesn't depend on when this runs.
  test('show night', async ({ page }) => {
    await login(page);
    // Tall enough for the ticket and the evening's times.
    await page.setViewportSize({ width: 1180, height: 860 });
    const show = await trpcMutation<{ id: string }>(page.request, 'shows.create', {
      ...TONIGHT,
      clientToday: TONIGHT.date,
    });
    try {
      await trpcMutation(page.request, 'shows.setPlan', { showId: show.id, ...TONIGHT_PLAN });
      await page.clock.setFixedTime(TONIGHT_NOW);
      await shoot(page, 'web-show-night-dark', async () => {
        await openAs(page, 'dark', `/shows/${show.id}`);
        await expect(page.getByTestId('evening-card')).toBeVisible({ timeout: 20_000 });
        await expect(page.getByText('42m')).toBeVisible();
        await expect(page.getByText('Until doors')).toBeVisible();
      });
    } finally {
      await trpcMutation(page.request, 'shows.delete', { showId: show.id });
    }
  });

  test('predicted setlist', async ({ page }) => {
    const id = await showId('Mitski', 'upcoming');
    await shoot(page, 'web-predicted-setlist-light', async () => {
      await openAs(page, 'light', `/shows/${id}`);
      await expect(page.getByRole('heading', { name: 'Mitski' }).first()).toBeVisible({ timeout: 20_000 });
      await openTab(page, /^Setlist/);
      // A confident prediction for an active tour starts spoiler-blurred.
      await page.getByRole('button', { name: 'Show me the show' }).click({ timeout: 20_000 });
      await expect(page.getByText('My Love Mine All Mine').first()).toBeVisible({ timeout: 20_000 });
      // Keep the tabs in frame but give the songs the rest of the screen.
    }, page.getByRole('tab', { name: /^Setlist/ }));
  });

  test('discover', async ({ page }) => {
    await shoot(page, 'web-discover-light', async () => {
      await openAs(page, 'light', '/discover');
      await expect(page.getByText('Caroline Polachek').first()).toBeVisible({ timeout: 20_000 });
    });
  });

  test('map', async ({ page }) => {
    await shoot(page, 'web-map-dark', async () => {
      await openAs(page, 'dark', '/map');
      await expect(page.locator('.leaflet-marker-icon, .leaflet-interactive').first()).toBeVisible({ timeout: 20_000 });
      // Let the basemap tiles settle.
      await page.waitForTimeout(2500);
    });
  });

  test('stats', async ({ page }) => {
    // Tall enough for the top venues and artists: early in a year the chart
    // above them is nearly empty.
    await page.setViewportSize({ width: 1180, height: 860 });
    await shoot(page, 'web-stats-light', async () => {
      await openAs(page, 'light', '/shows?view=past');
      await expect(page.getByText('Fontaines D.C.').first()).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: 'Stats', exact: true }).click();
      await expect(page.getByText(/Shows by month/)).toBeVisible();
    }, page.locator('.sl-tiles'));
  });
});
