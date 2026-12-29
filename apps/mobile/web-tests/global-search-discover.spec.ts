import { test, expect } from '@playwright/test';

// Coverage for the header-launched global search now surfacing
// not-yet-followed entities:
//   - the search affordance is reachable from a main tab header
//     (search-button) and opens the omnisearch modal;
//   - `discover.searchArtists` (Ticketmaster) and `venues.search`
//     (catalog) results render in decorated "to follow" sections,
//     deduped against the user's own log results;
//   - following an artist inline flips the row to its "Following" state;
//   - a Future show opens on Ticketmaster from its Tickets pill or a
//     swipe-left Tickets action, while a tap on the row still adds it.
//
// tRPC is mocked statefully so the inline follow mutation resolves like
// the real backend would.

const TEST_SESSION = {
  token: 'global-search-token',
  user: {
    id: 'global-search-user',
    email: 'global-search@showbook.dev',
    name: 'Global Search',
    image: null,
  },
};

// An owned artist whose name collides with a Ticketmaster hit — proves
// the dedupe drops the discoverable copy.
const OWNED_ARTIST = { id: 'p-owned', name: 'Phoenix', imageUrl: null, showCount: 3 };

const TM_ARTISTS = [
  { id: 'tm-phoenix', name: 'Phoenix', imageUrl: null, mbid: null }, // deduped out
  { id: 'tm-muna', name: 'Muna', imageUrl: null, mbid: null },
];

const CATALOG_VENUE = {
  id: 'venue-catalog',
  name: 'Brooklyn Steel',
  city: 'Brooklyn',
  stateRegion: 'NY',
  country: 'US',
  googlePlaceId: null,
  photoUrl: null,
  ticketmasterVenueId: null,
  pastShowsCount: 0,
  futureShowsCount: 0,
};

const TICKET_URL = 'https://www.ticketmaster.com/phoenix-brooklyn-ny-03-14-2099/event/1C00PHX';

const FUTURE_SHOWS = [
  {
    tmEventId: 'tm-evt-linked',
    title: 'Phoenix',
    date: '2099-03-14',
    kind: 'concert',
    venueName: 'Brooklyn Steel',
    venueCity: 'Brooklyn',
    performers: [{ name: 'Phoenix', tmAttractionId: 'tm-phoenix', imageUrl: null }],
    ticketUrl: TICKET_URL,
  },
  {
    tmEventId: 'tm-evt-unlinked',
    title: 'Phoenix Rising',
    date: '2099-04-02',
    kind: 'concert',
    venueName: 'Webster Hall',
    venueCity: 'New York',
    performers: [],
    ticketUrl: null,
  },
];

async function seedSession(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(
    ({ token, userJson }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    },
    { token: TEST_SESSION.token, userJson: JSON.stringify(TEST_SESSION.user) },
  );
}

async function installMocks(page: import('@playwright/test').Page): Promise<void> {
  const state = { artistFollowed: false };

  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const baseProcedure = (url.pathname.split('/api/trpc/')[1] ?? '').split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];

    const dataFor = (proc: string): unknown => {
      if (proc === 'search.global') {
        return { shows: [], performers: [OWNED_ARTIST], venues: [] };
      }
      if (proc === 'search.futureShows') return FUTURE_SHOWS;
      if (proc === 'discover.searchArtists') return TM_ARTISTS;
      if (proc === 'venues.search') return [CATALOG_VENUE];
      if (proc === 'performers.followAttraction') {
        state.artistFollowed = true;
        return { performerId: 'p-muna' };
      }
      if (proc === 'performers.list') return state.artistFollowed ? [{ id: 'p-muna' }] : [];
      // Discover feed invalidations fired by the follow mutation.
      if (proc === 'discover.followedFeed') return { items: [], nextCursor: null };
      if (proc === 'discover.followedArtistsFeed') return { items: [], nextCursor: null };
      if (proc === 'discover.nearbyFeed') return { items: [], hasRegions: false, nextCursors: {} };
      if (proc === 'shows.list') return [];
      return null;
    };

    const results = procedures.map((p) => ({ result: { data: { json: dataFor(p) } } }));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });
}

test.describe('mobile web — global search surfaces entities to follow', () => {
  test.beforeEach(async ({ page }) => {
    await seedSession(page);
    await installMocks(page);
  });

  test('header search opens omnisearch and lists not-followed artists + venues', async ({
    page,
  }) => {
    await page.goto('/(tabs)');
    await page.waitForLoadState('networkidle');

    // The search affordance lives in the header of a main tab.
    await page.getByTestId('search-button').first().click();

    const input = page.getByLabel('Search query');
    await expect(input).toBeVisible({ timeout: 5_000 });
    await input.fill('Phoenix');

    // Catalog venue renders in its decorated section.
    await expect(page.getByTestId(`search-discover-venue-${CATALOG_VENUE.id}`)).toBeVisible({
      timeout: 5_000,
    });
    await expect(page.getByRole('heading', { name: 'Venues to follow 1' })).toBeVisible();

    // Ticketmaster artist that is NOT already in the log renders; the
    // colliding "Phoenix" is deduped against the owned result.
    await expect(page.getByTestId('search-discover-artist-tm-muna')).toBeVisible();
    await expect(page.getByTestId('search-discover-artist-tm-phoenix')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Artists to follow 1' })).toBeVisible();
  });

  test('following a discoverable artist flips the row to Following', async ({ page }) => {
    await page.goto('/(tabs)');
    await page.waitForLoadState('networkidle');
    await page.getByTestId('search-button').first().click();

    const input = page.getByLabel('Search query');
    await expect(input).toBeVisible({ timeout: 5_000 });
    await input.fill('Muna');

    const row = page.getByTestId('search-discover-artist-tm-muna');
    await expect(row).toBeVisible({ timeout: 5_000 });
    await row.click();

    // Row flips to its followed state (label + pill both read "Following").
    await expect(page.getByLabel('Following Muna')).toBeVisible({ timeout: 5_000 });
  });

  test.describe('Future shows open on Ticketmaster', () => {
    test.beforeEach(async ({ page }) => {
      // RN-web's Linking.openURL is window.open; record instead of opening.
      await page.addInitScript(() => {
        const w = window as unknown as { __opened: string[] };
        w.__opened = [];
        window.open = ((url?: string | URL) => {
          w.__opened.push(String(url));
          return null;
        }) as typeof window.open;
      });
      await page.goto('/(tabs)');
      await page.waitForLoadState('networkidle');
      await page.getByTestId('search-button').first().click();
      const input = page.getByLabel('Search query');
      await expect(input).toBeVisible({ timeout: 5_000 });
      await input.fill('Phoenix');
      await expect(page.getByTestId('search-future-show-tm-evt-linked')).toBeVisible({
        timeout: 5_000,
      });
    });

    const opened = (page: import('@playwright/test').Page) =>
      page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);

    // Give a stray router.push time to land before asserting it didn't.
    const settle = (page: import('@playwright/test').Page) => page.waitForTimeout(600);

    const swipe = async (
      page: import('@playwright/test').Page,
      fromRight: boolean,
      distance: number,
    ) => {
      const box = await page.getByTestId('search-future-show-tm-evt-linked').boundingBox();
      if (!box) throw new Error('row has no box');
      const y = box.y + box.height / 2;
      const startX = fromRight ? box.x + box.width / 2 + 40 : box.x + 40;
      const dir = fromRight ? -1 : 1;
      await page.mouse.move(startX, y);
      await page.mouse.down();
      const steps = 20;
      for (let i = 1; i <= steps; i++) {
        await page.mouse.move(startX + dir * (distance * i) / steps, y);
      }
      await page.mouse.up();
    };

    test('the Ticketmaster button opens the event and does not add the show', async ({
      page,
    }) => {
      await page.getByTestId('search-future-show-tickets-tm-evt-linked').click();
      await expect.poll(() => opened(page)).toEqual([TICKET_URL]);
      await settle(page);
      expect(page.url()).not.toContain('/add/form');
    });

    test('a show without a primary Ticketmaster link has no Ticketmaster button', async ({
      page,
    }) => {
      await expect(page.getByTestId('search-future-show-tm-evt-unlinked')).toBeVisible();
      await expect(page.getByTestId('search-future-show-tickets-tm-evt-unlinked')).toHaveCount(0);
    });

    // The Tickets action is always drawn under the row, so "revealed" is
    // the row sliding left by the action's width, not the action's box.
    const rowX = async (page: import('@playwright/test').Page) =>
      (await page.getByTestId('search-future-show-tm-evt-linked').boundingBox())?.x ?? NaN;

    test('swiping left reveals a Tickets action', async ({ page }) => {
      const restX = await rowX(page);
      await swipe(page, true, 150);
      await expect.poll(() => rowX(page)).toBeLessThan(restX - 80);

      // Releasing the drag must not count as a tap on the row.
      await settle(page);
      expect(page.url()).not.toContain('/add/form');
      await page.getByTestId('search-future-show-swipe-tickets-tm-evt-linked').click();
      await expect.poll(() => opened(page)).toEqual([TICKET_URL]);
    });

    test('each swipe action is hidden until its own side is open', async ({ page }) => {
      const add = page.getByTestId('search-future-show-reveal-add-tm-evt-linked');
      const tickets = page.getByTestId('search-future-show-reveal-tickets-tm-evt-linked');
      await expect(add).toHaveCSS('opacity', '0');
      await expect(tickets).toHaveCSS('opacity', '0');

      // Mid-drag right: only Add shows, with no Tickets button over it.
      const box = await page.getByTestId('search-future-show-tm-evt-linked').boundingBox();
      if (!box) throw new Error('row has no box');
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + 40, y);
      await page.mouse.down();
      await page.mouse.move(box.x + 180, y, { steps: 20 });
      await expect(add).toHaveCSS('opacity', '1');
      await expect(tickets).toHaveCSS('opacity', '0');
      await page.mouse.move(box.x + 40, y, { steps: 10 });
      await page.mouse.up();
      await settle(page);

      await swipe(page, true, 150);
      await expect(tickets).toHaveCSS('opacity', '1');
      await expect(add).toHaveCSS('opacity', '0');
    });

    test('tapping the row while Tickets is revealed closes it instead of adding', async ({
      page,
    }) => {
      const restX = await rowX(page);
      await swipe(page, true, 150);
      await expect.poll(() => rowX(page)).toBeLessThan(restX - 80);
      await page.waitForTimeout(600);

      // The row has slid left by the action's width; tap its visible middle.
      await page
        .getByTestId('search-future-show-tm-evt-linked')
        .click({ position: { x: 160, y: 20 } });
      await expect.poll(() => rowX(page)).toBe(restX);
      await settle(page);
      expect(page.url()).not.toContain('/add/form');
      expect(await opened(page)).toEqual([]);
    });

    test('the hidden Tickets action is not a keyboard stop', async ({ page }) => {
      await expect(
        page.getByTestId('search-future-show-swipe-tickets-tm-evt-linked'),
      ).toHaveAttribute('tabindex', '-1');
    });

    test('swiping right past half the row opens the prefilled Add form', async ({ page }) => {
      await swipe(page, false, 320);

      await expect.poll(() => page.url()).toContain('/add/form');
      expect(page.url()).toContain('headliner=Phoenix');
      expect(await opened(page)).toEqual([]);
    });

    test('a short swipe right snaps back, and the next tap still adds', async ({ page }) => {
      await swipe(page, false, 80);
      await settle(page);
      expect(page.url()).not.toContain('/add/form');

      await page
        .getByTestId('search-future-show-tm-evt-linked')
        .click({ position: { x: 80, y: 20 } });
      await expect.poll(() => page.url()).toContain('/add/form');
    });

    test('tapping the row still opens the prefilled Add form', async ({ page }) => {
      await page
        .getByTestId('search-future-show-tm-evt-linked')
        .click({ position: { x: 80, y: 20 } });
      await expect.poll(() => page.url()).toContain('/add/form');
      expect(await opened(page)).toEqual([]);
    });
  });
});
