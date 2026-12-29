import { test, expect, type Page, type Route } from '@playwright/test';

// Datebook Me, Regions and Integrations (plan Task 4.7, M13 to M15).
//
// One assertion per control the screens had before the rebuild, at the three
// size classes (390x844 phone, 820x1180 iPad medium, 1366x1024 iPad tablet),
// plus the states the mockups skip (empty regions, Spotify disconnected,
// offline). tRPC is stubbed at the batch endpoint, so the screens render
// against fixed data.
//
// Screenshots: set DATEBOOK_SHOTS=<dir> (and DATEBOOK_SHOTS_LABEL, default
// `after`) to write light and dark captures of every screen at 390x844 and
// 820x1180 into <dir>. Without it the capture test is skipped.

const TOKEN = 'web-shim-test-token';
const USER = {
  id: 'web-shim-me',
  email: 'ethan@example.com',
  name: 'Ethan',
  image: null,
};

const VIEWPORTS = [
  { key: 'phone', width: 390, height: 844 },
  { key: 'medium', width: 820, height: 1180 },
  { key: 'tablet', width: 1366, height: 1024 },
] as const;

const REGIONS = [
  { id: 'r-sf', cityName: 'San Francisco', radiusMiles: 40, latitude: 37.77, longitude: -122.42, active: true },
  { id: 'r-la', cityName: 'Los Angeles', radiusMiles: 25, latitude: 34.05, longitude: -118.24, active: true },
  { id: 'r-pdx', cityName: 'Portland', radiusMiles: 25, latitude: 45.52, longitude: -122.68, active: false },
];

interface StubOptions {
  isAdmin?: boolean;
  regions?: typeof REGIONS;
  spotifyConnected?: boolean;
  /** The account's Spotify switch (`account.access`). Defaults to on. */
  spotifyEnabled?: boolean;
  /** Apple Music. Unset leaves it off, as on a server without the key. */
  appleMusic?: 'connected' | 'disconnected' | 'switched-off';
  connectedApps?: boolean;
}

function stubs(opts: StubOptions): Record<string, unknown> {
  return {
    'admin.amIAdmin': { isAdmin: opts.isAdmin ?? true },
    'preferences.get': {
      preferences: {
        compactMode: false,
        acceptedGmailScanAt: null,
        emailNotifications: true,
      },
      regions: opts.regions ?? REGIONS,
    },
    'account.access': {
      gmail: true,
      spotify: opts.spotifyEnabled !== false,
      appleMusic: opts.appleMusic !== undefined && opts.appleMusic !== 'switched-off',
      music: {
        spotify: { available: opts.spotifyEnabled !== false, on: true },
        appleMusic: {
          available: opts.appleMusic !== undefined,
          on: opts.appleMusic !== 'switched-off',
        },
      },
    },
    'appleMusic.connectionStatus': {
      enabled: opts.appleMusic !== undefined && opts.appleMusic !== 'switched-off',
      connected: opts.appleMusic === 'connected',
    },
    'spotify.connectionStatus':
      opts.spotifyEnabled === false
        ? // With the switch off the server reads as not connected.
          { connected: false, enabled: false }
        : opts.spotifyConnected === false
          ? { connected: false, enabled: true }
          : {
              connected: true,
              enabled: true,
              displayName: 'ethan',
              spotifyUserId: 'ethan',
              product: 'premium',
            },
    'mcpConnections.list':
      opts.connectedApps === false
        ? []
        : [
            {
              id: 'mcp-1',
              clientName: 'Claude',
              createdAt: '2026-11-02T18:00:00.000Z',
              lastUsedAt: '2026-12-09T18:00:00.000Z',
            },
          ],
    'admin.backfillVenueCoordinates': { total: 5, geocoded: 4, failed: 1 },
    'preferences.toggleRegion': { ok: true },
    'preferences.removeRegion': { ok: true },
  };
}

async function seedSession(page: Page, theme: 'light' | 'dark' = 'light'): Promise<void> {
  await page.addInitScript(
    ({ token, userJson, theme }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
      window.localStorage.setItem('secureStore::showbook.theme.preference', theme);
    },
    { token: TOKEN, userJson: JSON.stringify(USER), theme },
  );
}

async function mockTrpc(page: Page, opts: StubOptions = {}): Promise<void> {
  const data = stubs(opts);
  await page.route('**/api/trpc/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const procedurePath = url.pathname.split('/api/trpc/')[1] ?? '';
    const baseProcedure = procedurePath.split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];
    const results = procedures.map((proc) => ({
      result: { data: { json: proc in data ? data[proc] : null } },
    }));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
}

async function open(page: Page, path: string, ready: RegExp): Promise<void> {
  await page.goto(path);
  await expect(page.getByText(ready).first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(250);
}

/** The control is in the DOM, visible once scrolled to, and at least 44pt on its short side. */
async function reachable(page: Page, testId: string): Promise<void> {
  const el = page.getByTestId(testId).first();
  await el.scrollIntoViewIfNeeded();
  await expect(el, testId).toBeVisible();
  const box = await el.boundingBox();
  expect(box, `${testId} box`).not.toBeNull();
  expect(Math.min(box!.width, box!.height), `${testId} touch target`).toBeGreaterThanOrEqual(43.5);
}

/** No element wider than the window (the size-class audit's overflow rule, in brief). */
async function noHorizontalOverflow(page: Page): Promise<void> {
  const over = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    return Array.from(document.querySelectorAll('body *'))
      .filter((el) => (el as HTMLElement).checkVisibility?.() !== false)
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.right > w + 1).length;
  });
  expect(over, 'elements past the right edge').toBe(0);
}

async function columnWidth(page: Page): Promise<number> {
  const widths = await page
    .getByTestId('content-column')
    .evaluateAll((els) =>
      els
        .filter((el) => (el as HTMLElement).checkVisibility?.() !== false)
        .map((el) => Math.round(el.getBoundingClientRect().width)),
    );
  expect(widths.length, 'a visible content-column').toBeGreaterThan(0);
  return Math.max(...widths);
}

// The browser ignores the phone's text size, so the second pass sets the label
// size itself: 19.5px is 13pt at the control's 1.5x cap. Shrink-to-fit and the
// row label's extra room at large text need a phone to check.
for (const width of [320, 390, 440]) {
  for (const fontSize of [13, 19.5]) {
    test(`Me: segment labels fit at ${width}pt, ${fontSize}px text`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/me', /built-in integrations/i);
      for (const id of ['me-theme', 'me-density']) {
        const labels = await page.getByTestId(id).evaluate((track, size) => {
          const segments = Array.from(track.querySelectorAll<HTMLElement>('[role=button]'));
          const texts = segments.map((s) => s.firstElementChild as HTMLElement);
          for (const el of texts) el.style.fontSize = `${size}px`;
          return texts.map((el, i) => {
            const pad = getComputedStyle(segments[i]!);
            const room =
              segments[i]!.getBoundingClientRect().width -
              parseFloat(pad.paddingLeft) -
              parseFloat(pad.paddingRight);
            // The label's full width on one line, before any ellipsis or wrap.
            const probe = el.cloneNode(true) as HTMLElement;
            probe.style.cssText += ';position:absolute;max-width:none;width:max-content';
            document.body.appendChild(probe);
            const needed = probe.getBoundingClientRect().width;
            probe.remove();
            return { text: el.textContent, over: needed - room };
          });
        }, fontSize);
        expect(labels.length).toBeGreaterThan(1);
        for (const l of labels) expect(l.over, `${l.text} overflows`).toBeLessThanOrEqual(0.5);
      }
      await noHorizontalOverflow(page);
    });
  }
}

for (const vp of VIEWPORTS) {
  test.describe(`Datebook Me at ${vp.width}x${vp.height}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
    });

    test('Me: every row and control is reachable', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/me', /built-in integrations/i);

      await expect(page.getByText('Ethan', { exact: true })).toBeVisible();
      await expect(page.getByText(/ethan@example\.com/)).toBeVisible();
      for (const id of [
        'me-theme',
        'me-density',
        'integration-row-spotify',
        'integration-row-gmail',
        'integration-row-ticketmaster',
        'integration-row-google-places',
        'integration-row-wikidata',
        'connected-app-revoke-0',
        'me-venues-row',
        'me-artists-row',
        'me-regions-row',
        'me-pending-row',
        'me-sync-now',
        'me-admin-row',
        'me-sign-out',
      ]) {
        await reachable(page, id);
      }
      await expect(page.getByText(/Connected as ethan/)).toBeVisible();
      await expect(page.getByText(/San Francisco · 40mi · \+2 more/)).toBeVisible();
      await expect(page.getByText(/No changes pending/)).toBeVisible();
      await noHorizontalOverflow(page);
      if (vp.key !== 'phone') expect(await columnWidth(page)).toBeLessThanOrEqual(641);
      expect(errors).toEqual([]);
    });

    test('Me: theme and density segments switch', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/me', /built-in integrations/i);
      const theme = page.getByTestId('me-theme');
      await theme.getByRole('button', { name: 'Dark' }).click();
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('secureStore::showbook.theme.preference')))
        .toBe('dark');
      const density = page.getByTestId('me-density');
      await expect(density.getByRole('button', { name: 'Comfortable' })).toBeVisible();
      await expect(density.getByRole('button', { name: 'Compact' })).toBeVisible();
    });

    test('Admin: the Me row opens every job, grouped like web', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/me', /built-in integrations/i);
      await page.getByTestId('me-admin-row').click();
      await expect(page.getByTestId('admin-section')).toBeVisible({ timeout: 10_000 });
      for (const group of ['Venue maintenance', 'Performer enrichment', 'Setlist corpus']) {
        await expect(page.getByText(group, { exact: true })).toBeVisible();
      }
      for (const id of [
        'venue-coordinates',
        'venue-ticketmaster',
        'prune-orphans',
        'setlist-retry',
        'show-ticket-urls',
        'performer-mbids',
        'performer-ticketmaster',
        'performer-spotify',
        'performer-wikidata',
        'corpus-fill',
        'corpus-refresh',
      ]) {
        await reachable(page, `admin-row-${id}`);
      }
      await noHorizontalOverflow(page);
      if (vp.key !== 'phone') expect(await columnWidth(page)).toBeLessThanOrEqual(641);
    });

    test('Me: a non-admin has no Admin row', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page, { isAdmin: false });
      await open(page, '/me', /built-in integrations/i);
      await expect(page.getByTestId('me-sign-out')).toBeVisible();
      await expect(page.getByTestId('me-admin-row')).toHaveCount(0);
    });

    test('Regions: toggle, more sheet with remove, and add', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/regions', /add a region/i);
      for (const r of REGIONS) {
        await reachable(page, `region-toggle-${r.id}`);
        await reachable(page, `region-more-${r.id}`);
      }
      await expect(page.getByText('3 of 5 regions')).toBeVisible();
      await page.getByTestId('region-more-r-la').click();
      await expect(page.getByTestId('region-remove-r-la')).toBeVisible();
      await expect(page.getByTestId('region-sheet-toggle')).toBeVisible();
      await page.getByTestId('region-sheet-cancel').click();
      await expect(page.getByTestId('region-remove-r-la')).toBeHidden();
      await reachable(page, 'regions-add-button');
      await page.getByTestId('regions-add-button').click();
      await expect(page.getByTestId('regions-add-city-input')).toBeVisible();
      await noHorizontalOverflow(page);
      if (vp.key !== 'phone') expect(await columnWidth(page)).toBeLessThanOrEqual(641);
    });

    test('Regions: empty state', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page, { regions: [] });
      await open(page, '/regions', /add a region/i);
      await expect(page.getByText(/No regions yet/)).toBeVisible();
      await reachable(page, 'regions-add-button');
    });

    test('Spotify: connected controls', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/integrations/spotify', /Connected/);
      await expect(page.getByText(/ethan/).first()).toBeVisible();
      await reachable(page, 'spotify-import-artists');
      await reachable(page, 'spotify-disconnect-primary');
      await noHorizontalOverflow(page);
      if (vp.key !== 'phone') expect(await columnWidth(page)).toBeLessThanOrEqual(641);
    });

    test('Spotify: disconnected shows Connect', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page, { spotifyConnected: false });
      await open(page, '/integrations/spotify', /Connect Spotify/);
      await reachable(page, 'spotify-connect-primary');
    });

    test('Spotify: without the account switch there is no row and no connect', async ({
      page,
    }) => {
      await seedSession(page);
      await mockTrpc(page, { spotifyEnabled: false });
      await open(page, '/me', /built-in integrations/i);
      await expect(page.getByTestId('integration-row-gmail')).toBeVisible();
      await expect(page.getByTestId('integration-row-spotify')).toHaveCount(0);
      await expect(page.getByText(/spotify/i)).toHaveCount(0);

      // The screen is still routable: it says one line and offers nothing.
      await open(page, '/integrations/spotify', /This isn't available on this account\./);
      await expect(page.getByTestId('spotify-connect-primary')).toHaveCount(0);
      await expect(page.getByTestId('spotify-import-artists')).toHaveCount(0);
      await expect(page.getByText(/spotify/i)).toHaveCount(0);
    });

    test('Spotify: the privacy and terms wording opens before connecting', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page, { spotifyConnected: false });
      await open(page, '/integrations/spotify', /Connect Spotify/);
      await page.getByTestId('spotify-notice-toggle').click();
      await expect(page.getByText(/Spotify is a third-party beneficiary/)).toBeVisible();
      await noHorizontalOverflow(page);
    });

    test('Apple Music: a row and a switch, connected and not', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page, { appleMusic: 'connected' });
      await open(page, '/me', /built-in integrations/i);
      await reachable(page, 'integration-row-apple-music');
      await reachable(page, 'music-switch-spotify');
      await reachable(page, 'music-switch-appleMusic');
      await reachable(page, 'music-switch-playlists-public');
      const isPublic = page.getByRole('switch', { name: 'Make my playlists public on Apple Music' });
      await expect(isPublic).not.toBeChecked();
      const asked = page.waitForRequest(/account\.setAppleMusicPlaylistsPublic/);
      await isPublic.click();
      expect((await asked).postData()).toContain('"on":true');
      await open(page, '/integrations/apple-music', /Connected/);
      await reachable(page, 'apple-music-import-artists');
      await reachable(page, 'apple-music-disconnect-primary');
      await noHorizontalOverflow(page);
    });

    test('Apple Music: disconnected shows Connect', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page, { appleMusic: 'disconnected' });
      await open(page, '/integrations/apple-music', /Connect Apple Music/);
      await reachable(page, 'apple-music-connect-primary');
    });

    test('Apple Music: switched off keeps the switch and drops the row', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page, { appleMusic: 'switched-off' });
      await open(page, '/me', /built-in integrations/i);
      await reachable(page, 'music-switch-appleMusic');
      await expect(page.getByTestId('music-switch-playlists-public')).toHaveCount(0);
      await expect(page.getByTestId('integration-row-apple-music')).toHaveCount(0);
    });

    test('Gmail: idle controls', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/integrations/gmail', /what we store/i);
      await reachable(page, 'gmail-connect-primary');
      await noHorizontalOverflow(page);
      if (vp.key !== 'phone') expect(await columnWidth(page)).toBeLessThanOrEqual(641);
    });

    test('Built-in integration detail', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/integrations/ticketmaster', /what it powers/i);
      await expect(page.getByText('Connected', { exact: true }).first()).toBeVisible();
      await noHorizontalOverflow(page);
      if (vp.key !== 'phone') expect(await columnWidth(page)).toBeLessThanOrEqual(641);
    });
  });
}

// ---------------------------------------------------------------------------
// Captures for the PR: before and after, light and dark.
// ---------------------------------------------------------------------------

const SHOTS = process.env.DATEBOOK_SHOTS;
const LABEL = process.env.DATEBOOK_SHOTS_LABEL ?? 'after';

const SCREENS = [
  { name: 'me', path: '/me', ready: /built-in integrations/i },
  { name: 'admin', path: '/admin', ready: /backfill venue coordinates/i },
  { name: 'regions', path: '/regions', ready: /add a region/i },
  { name: 'gmail', path: '/integrations/gmail', ready: /what we store/i },
  { name: 'spotify', path: '/integrations/spotify', ready: /import followed artists/i },
  { name: 'ticketmaster', path: '/integrations/ticketmaster', ready: /what it powers/i },
] as const;

test.describe('captures', () => {
  test.skip(!SHOTS, 'set DATEBOOK_SHOTS to capture');
  for (const theme of ['light', 'dark'] as const) {
    for (const vp of [VIEWPORTS[0], VIEWPORTS[1], VIEWPORTS[2]]) {
      test(`${theme} ${vp.width}x${vp.height}`, async ({ page }) => {
        test.setTimeout(120_000);
        await seedSession(page, theme);
        await mockTrpc(page);
        for (const s of SCREENS) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.goto(s.path);
          const ok = await page
            .getByText(s.ready)
            .first()
            .waitFor({ timeout: 15_000 })
            .then(() => true)
            .catch(() => false);
          if (!ok) continue; // e.g. /admin before the route existed
          await page.waitForTimeout(400);
          const base = `${SHOTS}/${LABEL}-${s.name}-${theme}-${vp.width}x${vp.height}`;
          await page.screenshot({ path: `${base}.png` });
          // Full length: grow the window to the scroll content's height.
          const full = await page.evaluate(() => {
            let max = 0;
            document.querySelectorAll('div').forEach((d) => {
              if (d.scrollHeight > d.clientHeight + 4) max = Math.max(max, d.scrollHeight);
            });
            return max;
          });
          if (full > vp.height) {
            await page.setViewportSize({ width: vp.width, height: Math.min(full + 120, 4000) });
            await page.waitForTimeout(300);
            await page.screenshot({ path: `${base}-full.png` });
          }
        }
        // Fit-sized sheets: the Regions action sheet and an admin confirm.
        const sheets = [
          { name: 'regions-sheet', path: '/regions', ready: /add a region/i, tap: ['region-more-r-la'] },
          {
            name: 'admin-sheet',
            path: '/admin',
            ready: /backfill venue coordinates/i,
            tap: ['admin-row-corpus-fill'],
          },
        ];
        for (const s of sheets) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.goto(s.path);
          await page.getByText(s.ready).first().waitFor({ timeout: 15_000 });
          for (const id of s.tap) await page.getByTestId(id).click();
          await page.waitForTimeout(600);
          await page.screenshot({ path: `${SHOTS}/${LABEL}-${s.name}-${theme}-${vp.width}x${vp.height}.png` });
        }
      });
    }
  }
});
