import { test, expect, type Page } from '@playwright/test';
import { AUDIT_PROJECT, AUDIT_ROUTES, prepareAudit } from './helpers/audit';
import { workerIndex, workerShowId } from './helpers/auth';
import { gotoSettings, openSettingsRow } from './helpers/settings';

/**
 * Spotify is for a handful of accounts the operator picks. Nobody else should
 * see the word: signed in without it, or signed out. The privacy and terms
 * wording for it (SPOTIFY_NOTICE) is shown where those accounts connect it.
 */

test.beforeEach(() => {
  test.skip(test.info().project.name !== AUDIT_PROJECT, 'The copy is the same at every width.');
});

/** Everything a person or a link preview reads, plus where links go. */
async function mentions(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const check = (where: string, text: string | null | undefined) => {
      if (text && /spotify/i.test(text)) found.push(`${where}: ${text.trim().slice(0, 120)}`);
    };
    check('title', document.title);
    check('text', document.body.innerText.split('\n').filter((l) => /spotify/i.test(l)).join(' | '));
    for (const attr of ['content', 'href', 'aria-label', 'title', 'alt', 'placeholder']) {
      for (const el of document.querySelectorAll(`[${attr}]`)) {
        // Stylesheets and scripts are named after components.
        if (el.tagName === 'LINK') continue;
        check(attr, el.getAttribute(attr));
      }
    }
    return found;
  });
}

async function expectNoMention(page: Page, name: string) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  // A page that never rendered has no mentions either.
  await expect(page.locator('h1, h2, [role="heading"]').first(), name).toBeVisible();
  expect.soft(await mentions(page), name).toEqual([]);
}

test('an account without Spotify never sees it', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { ids } = await prepareAudit(browser);
  await page.goto(`/api/test/login?worker=${workerIndex()}&spotify=0`);
  await page.waitForURL('**/home');

  for (const route of AUDIT_ROUTES) {
    if (route.auth !== true || route.noFollows) continue;
    await page.goto(route.path(ids), { waitUntil: 'domcontentloaded' });
    if (route.after) {
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await route.after(page);
    }
    await expectNoMention(page, route.name);
  }

  const upcoming = await workerShowId(page, {
    headliner: 'Taylor Swift',
    venueName: 'Madison Square Garden',
    state: 'ticketed',
  });
  expect(upcoming).toBeTruthy();
  for (const id of [ids.showId, upcoming]) {
    for (const tab of ['setlist', 'media']) {
      await page.goto(`/shows/${id}?tab=${tab}`);
      await expectNoMention(page, `show ${tab}`);
    }
  }

  const refusal = await page.goto('/api/spotify');
  expect(refusal?.status()).toBe(403);
  await expect(page.getByText("This isn't available on this account.")).toBeVisible();
  expect(await mentions(page)).toEqual([]);

  const data = await page.request.get('/api/account/export');
  expect(data.ok()).toBe(true);
  expect(await data.text()).not.toMatch(/spotify/i);
});

test('a new account without Spotify never sees it', async ({ page }) => {
  const email = `e2e-empty-w${workerIndex()}@showbook.dev`;
  await page.goto(`/api/test/login?email=${encodeURIComponent(email)}&spotify=0`);
  await page.waitForURL('**/home');
  for (const path of ['/home', '/discover', '/artists', '/preferences']) {
    await page.goto(path);
    await expectNoMention(page, `empty ${path}`);
  }
});

test('a signed-out visitor never sees it', async ({ page }) => {
  for (const route of AUDIT_ROUTES) {
    if (route.auth !== false) continue;
    await page.goto(route.path({} as never));
    await expectNoMention(page, route.name);
  }
});

test('an account with Spotify still gets the song link and the Spotify terms', async ({ page, browser }) => {
  const { ids, cookies } = await prepareAudit(browser);
  await page.context().addCookies(cookies);
  await page.goto(`/api/test/login?worker=${workerIndex()}`);
  await page.waitForURL('**/home');
  await page.goto(`/songs/${ids.songId}`);
  await expect(page.getByTestId('song-spotify-link')).toBeVisible();
  await gotoSettings(page);
  await openSettingsRow(page, 'Spotify');
  await page.getByTestId('spotify-notice').getByText('Privacy and terms for Spotify').click();
  await expect(page.getByText('Spotify is a third-party beneficiary')).toBeVisible();
});

test('importing artists from an empty account shows the Spotify terms before connecting', async ({ page }) => {
  const email = `e2e-empty-w${workerIndex()}@showbook.dev`;
  await page.goto(`/api/test/login?email=${encodeURIComponent(email)}`);
  await page.waitForURL('**/home');
  // Home's first visit leads to Discover, where the import starts.
  await page.getByRole('link', { name: 'Explore shows' }).click();
  await page.waitForURL('**/discover');
  await page.locator('.discover-empty').getByRole('button', { name: 'Import from Spotify' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import from Spotify' });
  await expect(dialog.getByRole('button', { name: 'Connect Spotify' })).toBeVisible();
  await dialog.getByText('Privacy and terms for Spotify').click();
  await expect(dialog.getByText('Spotify is a third-party beneficiary')).toBeVisible();
});

test('the import pop-up offers to connect again when Spotify refuses the connection', async ({ page }) => {
  await page.route('**/api/trpc/**', async (route) => {
    const paths = new URL(route.request().url()).pathname.slice('/api/trpc/'.length).split(',');
    if (paths[0] === 'spotifyImport.listFollowed') {
      const error = {
        json: {
          message: 'spotify_not_connected',
          code: -32012,
          data: { code: 'PRECONDITION_FAILED', httpStatus: 412, path: paths[0] },
        },
      };
      return route.fulfill({ status: 412, json: [{ error }] });
    }
    const at = paths.indexOf('spotify.connectionStatus');
    if (at === -1) return route.continue();
    // A page change drops requests still in flight.
    const response = await route.fetch().catch(() => null);
    const body = await response?.json().catch(() => null);
    if (!response || !body) return route.abort().catch(() => {});
    body[at].result.data.json.connected = true;
    return route.fulfill({ response, json: body });
  });
  const email = `e2e-empty-w${workerIndex()}@showbook.dev`;
  await page.goto(`/api/test/login?email=${encodeURIComponent(email)}`);
  await page.waitForURL('**/home');
  // Home's first visit leads to Discover, where the import starts.
  await page.getByRole('link', { name: 'Explore shows' }).click();
  await page.waitForURL('**/discover');
  await page.locator('.discover-empty').getByRole('button', { name: 'Import from Spotify' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import from Spotify' });
  await dialog.getByRole('button', { name: 'Choose artists' }).click();
  await expect(dialog.getByText('Your Spotify connection has ended. Connect it again.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Connect Spotify' })).toBeVisible();
  await expect(dialog.getByTestId('spotify-notice')).toBeVisible();
});
