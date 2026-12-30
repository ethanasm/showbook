import { test, expect, type Page, type Route } from '@playwright/test';

// Datebook Me, Following and the connection screens (M13 to M15).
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
        acceptedAiAt: null,
        emailNotifications: true,
        setlistSpoilers: 'style_default',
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
    'emailForwarding.status': { configured: true, address: 'a@in.example.com', receivedToday: 0, dailyCap: 25 },
    'emailForwarding.pendingCount': { count: 0 },
    'venues.followed': [{ id: 'v-1', name: 'Fox Theater', city: 'Oakland' }],
    'performers.followed': [
      { id: 'p-1', name: 'Phoenix' },
      { id: 'p-2', name: 'Bon Iver' },
    ],
    'preferences.update': {
      compactMode: true,
      acceptedGmailScanAt: null,
      emailNotifications: true,
      setlistSpoilers: 'style_default',
    },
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

/** Stubs tRPC and returns the mutations the page sent, as "name body". */
async function mockTrpc(page: Page, opts: StubOptions = {}): Promise<string[]> {
  const data = stubs(opts);
  const writes: string[] = [];
  await page.route('**/api/trpc/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const procedurePath = url.pathname.split('/api/trpc/')[1] ?? '';
    const baseProcedure = procedurePath.split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];
    if (route.request().method() === 'POST') {
      writes.push(`${baseProcedure} ${route.request().postData() ?? ''}`);
    }
    const results = procedures.map((proc) => ({
      result: { data: { json: proc in data ? data[proc] : null } },
    }));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
  return writes;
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
      await open(page, '/me', /your stuff/i);
      for (const id of ['me-theme', 'me-spoilers']) {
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
      await mockTrpc(page, { appleMusic: 'connected' });
      await open(page, '/me', /your stuff/i);

      await expect(page.getByText('Ethan', { exact: true })).toBeVisible();
      await expect(page.getByText(/ethan@example\.com/)).toBeVisible();
      for (const id of [
        'me-appleMusic-row',
        'music-switch-appleMusic',
        'me-spotify-row',
        'music-switch-spotify',
        'me-ticket-emails-row',
        'me-assistants-row',
        'me-daily-email',
        'me-ai-help',
        'me-theme',
        'me-compact',
        'me-spoilers',
        'me-following-row',
        'me-artists-row',
        'me-venues-row',
        'me-offline-row',
        'me-admin-row',
        'me-export',
        'me-support',
        'me-sign-out',
        'me-delete',
      ]) {
        await reachable(page, id);
      }
      await expect(page.getByTestId('me-ticket-emails-row')).toContainText('Forwarding is on');
      await expect(page.getByTestId('me-assistants-row')).toContainText('Claude is connected');
      await noHorizontalOverflow(page);
      if (vp.key !== 'phone') expect(await columnWidth(page)).toBeLessThanOrEqual(641);
      expect(errors).toEqual([]);
    });

    test('Me: each preference saves', async ({ page }) => {
      await seedSession(page);
      const writes = await mockTrpc(page);
      await open(page, '/me', /your stuff/i);
      await page.getByTestId('me-theme').getByRole('button', { name: 'Dark' }).click();
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('secureStore::showbook.theme.preference')))
        .toBe('dark');

      const saved = (text: string) =>
        expect.poll(() => writes.filter((w) => w.startsWith('preferences.update')).join()).toContain(text);
      const compact = page.getByRole('switch', { name: 'Compact lists' });
      await expect(compact.locator('input')).not.toBeChecked();
      await compact.click();
      await saved('"compactMode":true');
      await expect(compact.locator('input')).toBeChecked();
      await page.getByRole('switch', { name: 'Daily email' }).click();
      await saved('"emailNotifications":false');
      await page.getByTestId('me-spoilers').getByRole('button', { name: 'Hide' }).click();
      await saved('"setlistSpoilers":"always_blur"');
    });

    test('Me: a music switch and its row do different things', async ({ page }) => {
      await seedSession(page);
      const writes = await mockTrpc(page, { appleMusic: 'connected' });
      await open(page, '/me', /your stuff/i);
      await page.getByTestId('music-switch-appleMusic').click();
      await expect.poll(() => writes.join()).toContain('account.setMusicService');
      await expect(page).toHaveURL(/\/me$/);
      await page.getByTestId('me-appleMusic-row').click();
      await expect(page.getByTestId('apple-music-import-artists')).toBeVisible();
      // Turning it off there leaves the screen, which has nothing left to show.
      await page.getByTestId('apple-music-use-switch').click();
      await expect(page).toHaveURL(/\/me$/);
    });

    test('Me: rows open their screens', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/me', /your stuff/i);
      await page.getByTestId('me-assistants-row').click();
      await reachable(page, 'connected-app-revoke-0');
      await noHorizontalOverflow(page);
      await page.goBack();
      await page.getByTestId('me-ticket-emails-row').click();
      await reachable(page, 'forwarding-scan-gmail');
    });

    test('Admin: the Me row opens every job, grouped like web', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/me', /your stuff/i);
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
      await open(page, '/me', /your stuff/i);
      await expect(page.getByTestId('me-sign-out')).toBeVisible();
      await expect(page.getByTestId('me-admin-row')).toHaveCount(0);
    });

    test('Following: lists, unfollows and resumes', async ({ page }) => {
      await seedSession(page);
      const writes = await mockTrpc(page);
      await open(page, '/following', /Bon Iver/);
      await expect(page.getByText('2 of 250')).toBeVisible();
      await reachable(page, 'following-add-artists');
      await reachable(page, 'following-remove-p-1');
      await page.getByTestId('following-remove-p-1').click();
      await expect.poll(() => writes.join()).toContain('performers.unfollow');

      const tabs = page.getByTestId('following-tabs');
      await tabs.getByRole('button', { name: 'Venues' }).click();
      await expect(page.getByText('Oakland')).toBeVisible();
      await tabs.getByRole('button', { name: 'Regions' }).click();
      await expect(page.getByText('Paused · within 25 miles')).toBeVisible();
      await expect(page.getByTestId('following-resume-r-sf')).toHaveCount(0);
      await reachable(page, 'following-resume-r-pdx');
      await page.getByTestId('following-resume-r-pdx').click();
      await expect.poll(() => writes.join()).toContain('preferences.toggleRegion');
      await page.getByTestId('following-add-regions').click();
      await expect(page.getByTestId('regions-add-city-input')).toBeVisible();
      await noHorizontalOverflow(page);
      if (vp.key !== 'phone') expect(await columnWidth(page)).toBeLessThanOrEqual(641);
    });

    test('Following: a region resumed offline is not offered again', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page);
      await page.route('**/api/trpc/preferences.toggleRegion**', (route) => route.abort());
      await open(page, '/following', /Bon Iver/);
      await page.getByTestId('following-tabs').getByRole('button', { name: 'Regions' }).click();
      await page.getByTestId('following-resume-r-pdx').click();
      await expect(page.getByText(/resume it when you're back online/)).toBeVisible();
      await expect(page.getByTestId('following-resume-r-pdx')).toHaveCount(0);
    });

    test('Me: two quick preference changes are both saved', async ({ page }) => {
      await seedSession(page);
      const writes = await mockTrpc(page);
      await page.route('**/api/trpc/preferences.update**', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 800));
        await route.fallback();
      });
      await open(page, '/me', /Compact lists/);
      const compact = page.getByRole('switch', { name: 'Compact lists' });
      await expect(compact.locator('input')).toBeEnabled();
      await compact.click();
      await page.getByRole('switch', { name: 'Daily email' }).click();
      const sent = () => writes.filter((w) => w.startsWith('preferences.update')).join();
      await expect.poll(sent).toContain('"compactMode":true');
      await expect.poll(sent).toContain('"emailNotifications":false');
      await expect(compact.locator('input')).toBeChecked();
    });

    test('Following: empty state', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page, { regions: [] });
      await open(page, '/following', /Bon Iver/);
      await page.getByTestId('following-tabs').getByRole('button', { name: 'Regions' }).click();
      await expect(page.getByText(/No regions yet/)).toBeVisible();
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
      await open(page, '/me', /your stuff/i);
      await expect(page.getByTestId('me-ticket-emails-row')).toBeVisible();
      await expect(page.getByTestId('me-spotify-row')).toHaveCount(0);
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
      await open(page, '/me', /your stuff/i);
      await reachable(page, 'me-appleMusic-row');
      await reachable(page, 'music-switch-spotify');
      await reachable(page, 'music-switch-appleMusic');
      await open(page, '/integrations/apple-music', /Use Apple Music/);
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

    test('Apple Music: switched off keeps the switch and opens nothing', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page, { appleMusic: 'switched-off' });
      await open(page, '/me', /your stuff/i);
      await reachable(page, 'music-switch-appleMusic');
      const row = page.getByTestId('me-appleMusic-row');
      await expect(row).toContainText('Off, hidden everywhere');
      await expect(row).not.toHaveAttribute('role', 'button');
    });

    test('Gmail: idle controls', async ({ page }) => {
      await seedSession(page);
      await mockTrpc(page);
      await open(page, '/integrations/gmail', /what we store/i);
      await reachable(page, 'gmail-connect-primary');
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
  { name: 'me', path: '/me', ready: /your stuff/i },
  { name: 'admin', path: '/admin', ready: /backfill venue coordinates/i },
  { name: 'following', path: '/following', ready: /follow an artist/i },
  { name: 'assistants', path: '/integrations/assistants', ready: /Claude/ },
  { name: 'gmail', path: '/integrations/gmail', ready: /what we store/i },
  { name: 'spotify', path: '/integrations/spotify', ready: /choose artists to follow/i },
  { name: 'apple-music', path: '/integrations/apple-music', ready: /choose artists to follow/i },
] as const;

test.describe('captures', () => {
  test.skip(!SHOTS, 'set DATEBOOK_SHOTS to capture');
  for (const theme of ['light', 'dark'] as const) {
    for (const vp of [VIEWPORTS[0], VIEWPORTS[1], VIEWPORTS[2]]) {
      test(`${theme} ${vp.width}x${vp.height}`, async ({ page }) => {
        test.setTimeout(120_000);
        await seedSession(page, theme);
        await mockTrpc(page, { appleMusic: 'connected' });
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
        // Fit-sized sheets: the delete choice and an admin confirm.
        const sheets = [
          { name: 'delete-sheet', path: '/me', ready: /your stuff/i, tap: ['me-delete'] },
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
