import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker, loginAsEmptyWorker } from './helpers/auth';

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
    await firstRow.click();
    await page.waitForURL(/\/shows\/[0-9a-f-]+/, { timeout: 8000 });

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

    // Click the ticket stub (the countdown) — it is the show's own link, not
    // an artist / venue link.
    await hero.getByTestId('next-up-stub').click();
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

    const miniCard = page.locator('[data-testid="upcoming-mini-card"]').first();
    // The seeded fixture may not have enough upcoming shows for mini cards to
    // render; skip rather than fail when they're absent.
    if ((await miniCard.count()) === 0) {
      test.skip(true, 'Seed has no mini upcoming cards');
    }
    await expect(miniCard).toBeVisible({ timeout: 8000 });
    const expectedId = await miniCard.getAttribute('data-show-id');
    expect(expectedId).toMatch(/^[0-9a-f-]+$/);
    await miniCard.click();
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

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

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
      const mini = main.getByTestId('upcoming-mini-card');
      if ((await mini.count()) > 0) {
        await mini.first().scrollIntoViewIfNeeded();
        await expect(mini.first()).toBeVisible();
        await expect(mini.first().locator('a[href^="/shows/"]')).toHaveCount(1);
        await expect(mini.first().locator('a[href^="/venues/"]')).toBeVisible();
      }

      const openInShows = main.getByRole('link', { name: 'Open in Shows' });
      await openInShows.scrollIntoViewIfNeeded();
      await expect(openInShows).toHaveAttribute('href', '/shows?view=past');

      const row = main.getByTestId('recent-row').first();
      await row.scrollIntoViewIfNeeded();
      await expect(row).toBeVisible();
      await expect(row.locator('a[href^="/shows/"]')).toHaveCount(1);
      await expect(row.locator('a[href^="/venues/"]')).toBeVisible();
      // Secondary actions are a hover popover with a mouse.
      await row.hover();
      const menu = page.getByRole('menu').first();
      await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeVisible();

      await noHorizontalOverflow(page);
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
      await noHorizontalOverflow(page);
    });
  }
});
