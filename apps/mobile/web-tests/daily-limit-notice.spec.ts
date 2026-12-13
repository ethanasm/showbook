import { test, expect } from '@playwright/test';

// The per-user daily cost cap, seen from the "Follow a venue" sheet.
//
// When Google Places search is refused by a daily limit (tRPC
// TOO_MANY_REQUESTS carrying `data.dailyLimit`), the sheet shows the
// "Daily limit reached" notice in the results instead of "No venues
// found", venues already in Showbook still come back, and Places is not
// asked again while the limit holds. Every Places request of the typing
// session carries one session token.

const TEST_SESSION = {
  token: 'daily-limit-token',
  user: {
    id: 'daily-limit-user',
    email: 'daily-limit@showbook.dev',
    name: 'Daily Limit',
    image: null,
  },
};

const LOCAL_VENUE = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Irving Plaza',
  city: 'New York',
  stateRegion: 'NY',
  country: 'US',
  googlePlaceId: null,
};

interface Counters {
  placesCalls: number;
  localCalls: number;
  sessionTokens: string[];
}

async function installMocks(
  page: import('@playwright/test').Page,
  counters: Counters,
  opts: { limited: boolean },
): Promise<void> {
  // The next UTC midnight, as the server sends it.
  const resetsAt = new Date(Date.now() + 6 * 60 * 60_000).toISOString();

  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const baseProcedure = (url.pathname.split('/api/trpc/')[1] ?? '').split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];
    let inputs: Record<string, { json?: { sessionToken?: string } }> = {};
    try {
      inputs = JSON.parse(url.searchParams.get('input') ?? '{}');
    } catch {
      inputs = {};
    }

    const dataFor = (proc: string): unknown => {
      if (proc === 'discover.followedFeed') return { items: [], nextCursor: null };
      if (proc === 'discover.followedArtistsFeed') return { items: [], nextCursor: null };
      if (proc === 'discover.nearbyFeed') return { items: [], hasRegions: false, nextCursors: {} };
      if (proc === 'venues.followed') return [];
      if (proc === 'performers.followed') return [];
      if (proc === 'preferences.get') {
        return { regions: [], notifications: { email: false, push: false }, emailDigest: { enabled: false } };
      }
      if (proc === 'discover.watchedAnnouncementIds') return [];
      if (proc === 'shows.list') return [];
      if (proc === 'venues.search') {
        counters.localCalls += 1;
        return [LOCAL_VENUE];
      }
      if (proc === 'enrichment.searchPlaces') return [];
      return null;
    };

    const results = procedures.map((proc, i) => {
      if (proc === 'enrichment.searchPlaces') {
        counters.placesCalls += 1;
        const token = (isBatch ? inputs[String(i)] : (inputs as { json?: { sessionToken?: string } }))
          ?.json?.sessionToken;
        if (token) counters.sessionTokens.push(token);
        if (opts.limited) {
          return {
            error: {
              json: {
                message: 'Daily limit reached for venue search. It resets at midnight UTC.',
                code: -32029,
                data: {
                  code: 'TOO_MANY_REQUESTS',
                  httpStatus: 429,
                  path: proc,
                  dailyLimit: { limit: 'places', resetsAt },
                },
              },
            },
          };
        }
      }
      return { result: { data: { json: dataFor(proc) } } };
    });
    const anyError = results.some((r) => 'error' in r);
    await route.fulfill({
      status: anyError ? (isBatch ? 207 : 429) : 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
}

async function openFollowVenueSheet(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(
    ({ token, userJson }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    },
    { token: TEST_SESSION.token, userJson: JSON.stringify(TEST_SESSION.user) },
  );
  await page.goto('/discover');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Venues' }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Search venues' }).first().click();
  await page.waitForTimeout(400);
}

test('venue search shows the daily-limit notice and keeps Showbook venues', async ({ page }) => {
  const counters: Counters = { placesCalls: 0, localCalls: 0, sessionTokens: [] };
  await installMocks(page, counters, { limited: true });
  await openFollowVenueSheet(page);

  const input = page.getByTestId('discover-add-venue-input');
  await input.fill('Irving');

  const notice = page.getByTestId('daily-limit-notice');
  await expect(notice).toBeVisible({ timeout: 5_000 });
  await expect(notice).toContainText('Daily limit reached');
  await expect(notice).toContainText('Venue search is paused until');
  // Not a dead end: the venue already in Showbook is still offered, and
  // the empty-results line does not show.
  await expect(page.getByTestId(`discover-add-venue-result-${LOCAL_VENUE.id}`)).toBeVisible();
  await expect(page.getByText('No venues found.')).toHaveCount(0);

  // The limit is not retried, and more typing does not ask Places again.
  await page.waitForTimeout(1_200);
  expect(counters.placesCalls).toBe(1);
  await input.fill('Irving Pl');
  await page.waitForTimeout(1_200);
  expect(counters.placesCalls).toBe(1);
  expect(counters.localCalls).toBeGreaterThanOrEqual(2);
  await expect(notice).toBeVisible();

  await page.screenshot({ path: test.info().outputPath('daily-limit-venue-sheet.png') });
});

test('venue search sends one Places session token per typing session', async ({ page }) => {
  const counters: Counters = { placesCalls: 0, localCalls: 0, sessionTokens: [] };
  await installMocks(page, counters, { limited: false });
  await openFollowVenueSheet(page);

  const input = page.getByTestId('discover-add-venue-input');
  await input.fill('Irv');
  await expect(page.getByTestId(`discover-add-venue-result-${LOCAL_VENUE.id}`)).toBeVisible({
    timeout: 5_000,
  });
  await input.fill('Irving');
  await expect.poll(() => counters.placesCalls, { timeout: 5_000 }).toBe(2);

  expect(counters.sessionTokens).toHaveLength(2);
  expect(counters.sessionTokens[0]).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  expect(counters.sessionTokens[1]).toBe(counters.sessionTokens[0]);

  // Clearing the box ends the session; the next search has a new token.
  await input.fill('');
  await input.fill('Bow');
  await expect.poll(() => counters.placesCalls, { timeout: 5_000 }).toBe(3);
  expect(counters.sessionTokens[2]).not.toBe(counters.sessionTokens[0]);
});
