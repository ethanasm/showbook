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

test.describe('Home page — nothing saved yet', () => {
  test('offers adding a show first, then looking around', async ({ page }) => {
    await loginEmpty(page);
    // Scope to <main>: React 18 streaming SSR leaves a hidden suspense
    // template (`<div hidden id="S:0">`) that contains a duplicate copy of
    // the rendered subtree, which trips strict-mode locators.
    const empty = page.getByRole('main').getByTestId('home-empty-state');
    await expect(empty.getByRole('heading', { level: 1, name: 'Your logbook' })).toBeVisible({ timeout: 10000 });
    await expect(empty.getByRole('heading', { name: 'Remember every show' })).toBeVisible();
    await expect(empty.getByRole('link', { name: 'Explore shows' })).toHaveAttribute('href', '/discover');
    await page.screenshot({ path: 'test-results/screenshots/home-empty-state.png', fullPage: true });

    await empty.getByRole('link', { name: 'Add a show' }).click();
    await page.waitForURL('**/add', { timeout: 8000 });
  });
});

test.describe('Home page — seeded shows', () => {
  test.beforeEach(async ({ page }) => {
    await loginSeeded(page);
  });

  const hero = (page: Page) => page.getByRole('main').getByTestId('hero-card');

  test('the ticket opens its show, and its venue opens the venue', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Next up' })).toBeVisible({ timeout: 10000 });
    const id = await hero(page).getAttribute('data-show-id');
    await expect(hero(page).locator('a[href^="/venues/"]')).toHaveAttribute('href', /^\/venues\/[0-9a-f-]+$/);
    // The stub's own button goes there too; this is the ticket's surface.
    await clickSurface(page, hero(page));
    await page.waitForURL(`**/shows/${id}`, { timeout: 8000 });

    await page.goBack();
    await hero(page).locator('a[href^="/venues/"]').click();
    await page.waitForURL(/\/venues\/[0-9a-f-]+$/, { timeout: 8000 });
  });

  for (const testId of ['upcoming-mini-card', 'recent-row']) {
    test(`a ${testId} opens its show`, async ({ page }) => {
      const row = page.getByRole('main').getByTestId(testId).first();
      await expect(row).toBeVisible({ timeout: 10000 });
      const id = await row.getAttribute('data-show-id');
      await row.click();
      await page.waitForURL(`**/shows/${id}`, { timeout: 8000 });
    });
  }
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
      await expect(main.getByRole('heading', { level: 1, name: 'Next up' })).toBeVisible({ timeout: 10000 });
      await expect(main.getByRole('link', { name: 'All shows' })).toHaveAttribute('href', '/shows');

      const hero = main.getByTestId('hero-card');
      await expect(hero.getByTestId('show-stub')).toContainText('Show details');
      await expect(hero.locator('a[href^="/venues/"]')).toBeVisible();

      await expect(main.getByRole('link', { name: 'See all: Coming up' })).toHaveAttribute('href', '/shows?view=upcoming');
      await expect(main.getByTestId('upcoming-mini-card')).toHaveCount(3);
      await expect(main.getByRole('link', { name: 'See all: Recently' })).toHaveAttribute('href', '/shows?view=past');
      await expect(main.getByTestId('recent-row')).toHaveCount(3);
      for (const link of await main.getByTestId('home-dashboard').getByRole('link').all()) {
        if (await link.evaluate((el) => el.closest('.sp-hero') !== null)) continue;
        expect((await link.boundingBox())!.height, await link.innerText()).toBeGreaterThanOrEqual(44);
      }

      // Hovering leaves a row alone; its actions are on right-click.
      const row = main.getByTestId('recent-row').first();
      await row.scrollIntoViewIfNeeded();
      await row.hover();
      await expect(page.getByRole('menu')).toHaveCount(0);
      await row.click({ button: 'right' });
      const menu = page.getByRole('menu').first();
      await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeVisible();

      await expectNoHorizontalOverflow(page);
    });
  }
});

test('three upcoming rows clear the bottom bar on a phone', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-dark', 'sets its own viewport');
  await loginSeeded(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const last = page.getByRole('main').getByTestId('upcoming-mini-card').nth(2);
  await expect(last).toBeVisible({ timeout: 10000 });
  const row = (await last.boundingBox())!;
  const bar = (await page.locator('.app-shell__bottom-bar').boundingBox())!;
  expect(row.y + row.height).toBeLessThanOrEqual(bar.y);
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
