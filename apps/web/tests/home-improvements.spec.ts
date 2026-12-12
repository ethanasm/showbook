import { test, expect, type Locator, type Page } from '@playwright/test';
import { loginAndSeedAsWorker, loginAsEmptyWorker, loginAsWorker } from './helpers/auth';
import { expectNoHorizontalOverflow, seedVariant } from './helpers/audit';

/**
 * Click a full-card link through the card's own surface, the way a person
 * does: inner artist and venue links sit above the card link, so a click
 * on the element's centre could land on one of those instead.
 */
async function clickSurface(page: Page, target: Locator, x = 24) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + x, box.y + box.height / 2);
}

async function loginEmpty(page: Page) {
  // Per-worker empty user so seeded tests don't interfere.
  await loginAsEmptyWorker(page);
}

async function loginSeeded(page: Page) {
  await loginAndSeedAsWorker(page);
}

test.describe('Home page — empty state', () => {
  test('shows Get Started hub with all four onboarding doors when no shows exist', async ({ page }) => {
    await loginEmpty(page);
    // Scope to <main>: React 18 streaming SSR leaves a hidden suspense
    // template (`<div hidden id="S:0">`) that contains a duplicate copy of
    // the rendered subtree, which trips strict-mode locators.
    const empty = page.getByRole('main').getByTestId('home-empty-state');
    await expect(empty).toBeVisible({ timeout: 10000 });

    const hub = empty.getByTestId('get-started-hub');
    await expect(hub).toBeVisible();
    await expect(hub.getByRole('heading', { name: /Build your showbook/i })).toBeVisible();

    // All four doors render so users see every onboarding option in one grid.
    await expect(hub.getByTestId('get-started-door-gmail')).toBeVisible();
    await expect(hub.getByTestId('get-started-door-discover')).toBeVisible();
    await expect(hub.getByTestId('get-started-door-spotify')).toBeVisible();
    await expect(hub.getByTestId('get-started-door-add')).toBeVisible();

    await page.screenshot({
      path: 'test-results/screenshots/home-empty-state.png',
      fullPage: true,
    });
  });

  test('Gmail door navigates to Past shows with ?gmail=1', async ({ page }) => {
    await loginEmpty(page);
    const empty = page.getByRole('main').getByTestId('home-empty-state');
    await expect(empty).toBeVisible({ timeout: 10000 });

    await empty.getByTestId('get-started-door-gmail').click();
    // The shows page opens the Gmail modal — just verify navigation happened.
    await page.waitForURL('**/shows?view=past*', { timeout: 8000 });
  });
});

test.describe('Home page — seeded shows', () => {
  test.beforeEach(async ({ page }) => {
    await loginSeeded(page);
  });

  test('hero card venue link points at /venues/[id]', async ({ page }) => {
    // Wait for the home page hero card to appear
    await page.waitForSelector('text=Next up', { timeout: 10000 });

    // Find the venue link inside the hero card area (MapPin is before venue name)
    // The hero card venue is a Link to /venues/[id]
    const venueLinks = page.locator('a[href^="/venues/"]');
    await expect(venueLinks.first()).toBeVisible({ timeout: 8000 });

    const href = await venueLinks.first().getAttribute('href');
    expect(href).toMatch(/^\/venues\/[0-9a-f-]+$/);

    await page.screenshot({
      path: 'test-results/screenshots/home-hero-venue-link.png',
      fullPage: true,
    });
  });

  test('recent row click navigates to show detail', async ({ page }) => {
    // Ensure the Recent section is visible
    await page.waitForSelector('text=Recent', { timeout: 10000 });

    // Recent rows have data-testid="recent-row"
    const firstRow = page.locator('[data-testid="recent-row"]').first();
    await expect(firstRow).toBeVisible({ timeout: 8000 });
    const expectedId = await firstRow.getAttribute('data-show-id');
    // The day tile, left of the inner links.
    await clickSurface(page, firstRow);
    await page.waitForURL(new RegExp(`/shows/${expectedId}`), { timeout: 8000 });

    await page.screenshot({
      path: 'test-results/screenshots/home-recent-row-nav.png',
      fullPage: true,
    });
  });

  test('hero card click navigates to show detail', async ({ page }) => {
    await page.waitForSelector('text=Next up', { timeout: 10000 });

    const hero = page.getByRole('main').getByTestId('hero-card').first();
    await expect(hero).toBeVisible({ timeout: 8000 });
    const expectedId = await hero.getAttribute('data-show-id');
    expect(expectedId).toMatch(/^[0-9a-f-]+$/);

    // The countdown stub sits under the full-ticket link, so clicking it
    // opens the show rather than an artist or venue.
    await clickSurface(page, hero.getByTestId('next-up-stub'));
    await page.waitForURL(new RegExp(`/shows/${expectedId}`), { timeout: 8000 });
  });

  test('hero card artist link still navigates to artist (not show detail)', async ({ page }) => {
    await page.waitForSelector('text=Next up', { timeout: 10000 });

    const hero = page.getByRole('main').getByTestId('hero-card').first();
    await expect(hero).toBeVisible({ timeout: 8000 });
    const artistLink = hero.locator('a[href^="/artists/"]').first();
    await expect(artistLink).toBeVisible({ timeout: 8000 });
    await artistLink.click();
    await page.waitForURL(/\/artists\/[0-9a-f-]+/, { timeout: 8000 });
  });

  test('upcoming mini card click navigates to show detail', async ({ page }) => {
    await page.waitForSelector('text=Next up', { timeout: 10000 });

    // The worker seed has seven upcoming shows, so three cards render.
    const miniCard = page.locator('[data-testid="upcoming-mini-card"]').first();
    await expect(miniCard).toBeVisible({ timeout: 8000 });
    const expectedId = await miniCard.getAttribute('data-show-id');
    expect(expectedId).toMatch(/^[0-9a-f-]+$/);
    await clickSurface(page, miniCard);
    await page.waitForURL(new RegExp(`/shows/${expectedId}`), { timeout: 8000 });
  });

  test('page title visible instead of greeting', async ({ page }) => {
    await page.waitForSelector('[data-testid="home-wordmark"]', { timeout: 10000 });
    await expect(page.locator('[data-testid="home-wordmark"]')).toBeVisible();
    // Greeting text should not appear
    const bodyText = await page.textContent('body');
    expect(bodyText).not.toMatch(/Good (morning|afternoon|evening)/);
  });

  test('home stats show Shows, Venues, Artists but not Spent', async ({ page }) => {
    // Stats labels are inside the home top bar (data-testid="home-stats")
    const stats = page.locator('[data-testid="home-stats"]');
    await expect(stats).toBeVisible({ timeout: 10000 });
    // Sentence case in the DOM and on screen — the redesign drops the
    // uppercase transform these labels used to carry.
    await expect(stats.getByText('shows', { exact: true })).toBeVisible();
    await expect(stats.getByText('venues', { exact: true })).toBeVisible();
    await expect(stats.getByText('artists', { exact: true })).toBeVisible();
    // Spent column should not be present
    await expect(stats.getByText('spent', { exact: true })).toHaveCount(0);
  });
});

// ── Datebook Home: every control reachable at each width class ─────────
// One assertion per control from the screen's checklist, at a compact,
// medium and wide viewport. Runs once (desktop project) since it sets its
// own viewport sizes.
const REACH_WIDTHS = [390, 820, 1366] as const;


test.describe('Home — controls reachable at every width (mouse)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-dark', 'sets its own viewports');
    await loginSeeded(page);
  });

  for (const width of REACH_WIDTHS) {
    test(`dashboard controls at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const main = page.getByRole('main');
      await expect(main.getByTestId('home-wordmark')).toBeVisible({ timeout: 10000 });
      await expect(main.getByTestId('home-stats')).toBeVisible();

      const hero = main.getByTestId('hero-card');
      await expect(hero).toBeVisible();
      await expect(hero.getByText('Next up')).toBeVisible();
      await expect(hero.locator('a[href^="/artists/"]').first()).toBeVisible();
      await expect(hero.locator('a[href^="/venues/"]').first()).toBeVisible();
      await expect(hero.getByTestId('next-up-stub')).toBeVisible();

      await expect(main.getByRole('link', { name: /^See all \d+ upcoming$/ })).toBeVisible();
      await expect(hero.locator('a[href^="/shows/"]')).toHaveCount(1);
      const mini = main.getByTestId('upcoming-mini-card');
      await expect(mini).toHaveCount(3);
      await mini.first().scrollIntoViewIfNeeded();
      await expect(mini.first()).toBeVisible();
      await expect(mini.first().locator('a[href^="/shows/"]')).toHaveCount(1);
      // Theatre productions have no performer link; the cards that do link.
      await expect(mini.locator('a[href^="/artists/"]').first()).toBeVisible();
      await expect(mini.first().locator('a[href^="/venues/"]')).toBeVisible();

      const openInShows = main.getByRole('link', { name: 'Open in Shows' });
      await openInShows.scrollIntoViewIfNeeded();
      await expect(openInShows).toHaveAttribute('href', '/shows?view=past');

      const row = main.getByTestId('recent-row').first();
      await row.scrollIntoViewIfNeeded();
      await expect(row).toBeVisible();
      await expect(row.locator('a[href^="/shows/"]')).toHaveCount(1);
      await expect(row.locator('a[href^="/artists/"]').first()).toBeVisible();
      await expect(row.locator('a[href^="/venues/"]')).toBeVisible();
      // Secondary actions are a hover popover with a mouse.
      await row.hover();
      const menu = page.getByRole('menu').first();
      await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeVisible();

      await expectNoHorizontalOverflow(page);
    });
  }
});

test.describe('Home — row actions on touch', () => {
  test.use({ hasTouch: true, isMobile: false });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-dark', 'sets its own viewports');
    await loginSeeded(page);
  });

  for (const width of [390, 1366] as const) {
    test(`recent row More button opens a sheet at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const row = page.getByRole('main').getByTestId('recent-row').first();
      await row.scrollIntoViewIfNeeded();
      await expect(row).toBeVisible({ timeout: 10000 });
      const more = page.getByRole('button', { name: /^More actions for / }).first();
      await expect(more).toBeVisible();
      const box = await more.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await more.tap();
      const sheet = page.getByRole('dialog');
      await expect(sheet.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
      await expect(sheet.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
    });
  }
});

test.describe('Home — Get started hub at every width', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-dark', 'sets its own viewports');
    await loginEmpty(page);
  });

  for (const width of REACH_WIDTHS) {
    test(`all five doors reachable at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const hub = page.getByRole('main').getByTestId('get-started-hub');
      await expect(hub).toBeVisible({ timeout: 10000 });
      await expect(hub.getByRole('heading', { level: 1, name: 'Build your showbook' })).toBeVisible();
      for (const id of ['gmail', 'setlistfm', 'spotify', 'discover', 'add']) {
        const door = hub.getByTestId(`get-started-door-${id}`);
        await door.scrollIntoViewIfNeeded();
        await expect(door).toBeVisible();
        const box = await door.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
      await expectNoHorizontalOverflow(page);

      // The Spotify door is a button that opens the import modal in place.
      const spotify = hub.getByTestId('get-started-door-spotify');
      await spotify.scrollIntoViewIfNeeded();
      await spotify.click();
      const title = page.getByText('Import from Spotify', { exact: true });
      await expect(title).toBeVisible();
      await page.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(title).toBeHidden();
      await expect(hub).toBeVisible();
    });
  }
});

// The checklist card: shows but no follows, so at least the follow step is
// pending. The worker's user is reseeded around this block (every seeded
// show id changes) and restored afterwards.
test.describe('Home — Get started checklist at every width', () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeAll(async ({ browser }, testInfo) => {
    if (testInfo.project.name !== 'desktop-dark') return;
    await seedVariant(browser, true);
  });
  test.afterAll(async ({ browser }, testInfo) => {
    if (testInfo.project.name !== 'desktop-dark') return;
    await seedVariant(browser, false);
  });
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-dark', 'sets its own viewports');
    await loginAsWorker(page);
  });

  for (const width of REACH_WIDTHS) {
    test(`steps and Dismiss reachable at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const card = page.getByRole('main').getByTestId('get-started-card');
      await expect(card).toBeVisible({ timeout: 10000 });
      await expect(card.getByRole('heading', { name: /Get started/ })).toBeVisible();
      await expect(card.getByTestId('get-started-progress')).toHaveText(/^\d of 3$/);

      // Done steps are text; pending ones are links to where you do them.
      await expect(card.getByTestId('get-started-step-add')).not.toHaveAttribute('href');
      const follow = card.getByTestId('get-started-step-follow');
      await expect(follow).toHaveAttribute('href', '/discover');
      expect((await follow.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const region = card.getByTestId('get-started-step-region');
      if ((await region.getAttribute('href')) !== null) {
        await expect(region).toHaveAttribute('href', '/discover?tab=regions');
      }

      const dismiss = card.getByRole('button', { name: 'Dismiss get started' });
      const box = (await dismiss.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalOverflow(page);

      await dismiss.click();
      await expect(card).toBeHidden();
      // Dismissal sticks across a reload.
      await page.reload();
      await expect(page.getByRole('main').getByTestId('hero-card')).toBeVisible({ timeout: 10000 });
      await expect(page.getByRole('main').getByTestId('get-started-card')).toHaveCount(0);
    });
  }

  test('a pending step opens its page', async ({ page }) => {
    const card = page.getByRole('main').getByTestId('get-started-card');
    await expect(card).toBeVisible({ timeout: 10000 });
    await card.getByTestId('get-started-step-follow').click();
    await page.waitForURL('**/discover', { timeout: 8000 });
  });
});
