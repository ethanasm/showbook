import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';
import { gotoSettled } from './helpers/streaming';

/**
 * Task 2.9 (W19-W22): every control on the global search palette, list
 * search bar, pager, sort header, context menu, editable name and the
 * not-found page is reachable at a compact (390), medium (820) and wide
 * (1366) width. Runs in the desktop project only; each case sets its own
 * viewport.
 */
const WIDTHS = [390, 820, 1366] as const;

async function inViewport(page: Page, testId: string) {
  const box = await page.getByTestId(testId).first().boundingBox();
  expect(box, `${testId} has a box`).not.toBeNull();
  const vp = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('Datebook search, menus, loading and error states', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-dark', 'sets its own viewports');
    await loginAndSeedAsWorker(page);
  });

  for (const width of WIDTHS) {
    test(`global search palette at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await gotoSettled(page, '/home');
      const trigger = page.getByTestId('global-search-trigger');
      await trigger.click();
      const panel = page.getByTestId('global-search-panel');
      await expect(panel).toBeVisible();
      await expect(panel).toHaveAttribute('role', 'dialog');
      await inViewport(page, 'global-search-panel');
      if (width < 600) {
        // Full screen under 600.
        const box = await panel.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(width - 1);
      } else {
        const box = await panel.boundingBox();
        expect(box!.width).toBeLessThanOrEqual(width >= 900 ? 640 : 560);
      }
      const input = page.getByTestId('global-search-input');
      await expect(input).toBeFocused();
      await input.fill('radiohead');
      await expect(page.getByTestId('global-search-result-show').first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
      await noHorizontalScroll(page);

      // A press on the panel's static parts keeps the keys working.
      await panel.locator('.global-search__section-title, .global-search__status').first().click();
      await expect(input).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await trigger.click();
      await input.fill('radiohead');
      await expect(page.getByTestId('global-search-result-show').first()).toBeVisible({ timeout: 10_000 });

      // Close button, then focus returns to the trigger.
      await panel.getByRole('button', { name: 'Close' }).click();
      await expect(panel).toHaveCount(0);
      await expect(trigger).toBeFocused();

      // Keyboard: ⌘K, type, Enter opens the highlighted result.
      await page.keyboard.press('ControlOrMeta+k');
      await expect(input).toBeFocused();
      await input.fill('radiohead');
      await expect(page.getByTestId('global-search-result-show').first()).toBeVisible({ timeout: 10_000 });
      await page.keyboard.press('Enter');
      await page.waitForURL(/\/shows\/[0-9a-f-]+/);
    });

    test(`list search, pager, sort header and context menu at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });

      await gotoSettled(page, '/shows?view=past');
      const search = page.getByTestId('shows-search-input');
      await expect(search).toBeVisible();
      await search.fill('zz');
      await page.getByTestId('shows-search-input-clear').click();
      await expect(search).toHaveValue('');
      await search.fill('zz');
      await search.press('Escape');
      await expect(search).toHaveValue('');

      await gotoSettled(page, '/venues');
      const main = page.getByRole('main');
      await expect(main.locator('a[href^="/venues/"]').first()).toBeVisible({ timeout: 10_000 });
      // Single-page seed list hides pagination cleanly so it never overlaps cards.
      if ((await main.getByTestId('pagination-footer').count()) > 0) {
        await expect(main.getByTestId('pagination-prev')).toBeVisible();
        await expect(main.getByTestId('pagination-next')).toBeVisible();
      }

      // Venues renders the sort chips (under 1200) and the table head (from
      // 1200); CSS shows one of them.
      const sort = main.locator('[data-testid="sort-header-name"]:visible');
      await expect(sort).toBeVisible();
      const before = await sort.getAttribute('data-sort-active');
      await sort.click();
      await expect(sort).not.toHaveAttribute('data-sort-active', before ?? '__none__');
      await noHorizontalScroll(page);

      // Right-click a venue row: a Datebook menu that keyboard users can walk.
      await main.locator('a[href^="/venues/"]').first().click({ button: 'right' });
      const menu = page.getByTestId('context-menu');
      await expect(menu).toBeVisible();
      await expect(menu.getByRole('menuitem').first()).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(menu.getByRole('menuitem').nth(1)).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    });

    test(`editable name has a Rename button at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await gotoSettled(page, '/venues');
      const href = await page
        .getByRole('main')
        .locator('a[href^="/venues/"]')
        .first()
        .getAttribute('href');
      expect(href).toBeTruthy();
      await gotoSettled(page, href!);
      const rename = page.getByRole('button', { name: /^Rename / });
      await rename.focus();
      await expect(rename).toBeVisible();
      await rename.press('Enter');
      const input = page.getByLabel('Name', { exact: true });
      await expect(input).toBeFocused();
      await input.press('Escape');
      await expect(input).toHaveCount(0);
      await expect(rename).toBeFocused();
    });

    test(`not-found page at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/this-route-does-not-exist');
      await expect(page.getByRole('heading', { level: 1, name: "Couldn't find that page" })).toBeVisible();
      for (const name of ['Home', 'Upcoming shows', 'Past shows']) {
        await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
      }
      await noHorizontalScroll(page);
    });
  }
});
