import { test, expect } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';

// Row menu on the /shows list: a hover popover with a mouse, a More button
// and a sheet on touch (even at 1366 wide, as on an iPad), right-click for both.

test.describe('Row menu, mouse', () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test('hovering a Shows row shows a menu with Edit', async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await page.goto('/shows?view=past');
    const row = page.locator('.show-row').first();
    await expect(row).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await row.hover();
    const menu = page.getByRole('menu').first();
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^More actions for/ })).toHaveCount(0);
  });

  test('right-click opens the same menu', async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await page.goto('/shows?view=past');
    const row = page.locator('.show-row').first();
    await row.click({ button: 'right' });
    const menu = page.getByRole('menu').first();
    await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  // The hover popover used to hang below its row over the next two or three
  // rows, so a click aimed at the row below could land on "Mark as attended".
  test('with the popover open, a click on the row below reaches that row', async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await page.goto('/shows?view=past');
    const rows = page.locator('.show-row');
    await expect(rows.nth(1)).toBeVisible();
    await rows.first().hover();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();

    const menuBox = (await menu.boundingBox())!;
    const first = (await rows.first().boundingBox())!;
    expect(menuBox.y, 'popover top inside its row').toBeGreaterThanOrEqual(first.y);
    expect(menuBox.y + menuBox.height, 'popover bottom inside its row').toBeLessThanOrEqual(first.y + first.height);

    // A point in the next row, under where the old popover hung (its right
    // 232px), on a plain cell rather than a link or the expand button.
    const point = await rows.nth(1).evaluate((row) => {
      const r = row.getBoundingClientRect();
      const y = r.top + r.height / 2;
      for (let x = r.right - 20; x > r.right - 232; x -= 6) {
        const hit = document.elementFromPoint(x, y);
        if (hit && row.contains(hit) && !hit.closest('a, button')) return { x, y };
      }
      return null;
    });
    expect(point, 'a plain cell of the next row under the old popover').not.toBeNull();
    // Move straight down from the open popover, as a user would.
    await page.mouse.move(point!.x, first.y + first.height / 2);
    await page.mouse.move(point!.x, point!.y, { steps: 4 });
    const headliner = (await rows.nth(1).locator('.show-row__headliner').first().innerText()).trim();
    await page.mouse.click(point!.x, point!.y);
    await expect(page).toHaveURL(/\/shows\/[0-9a-f-]+$/);
    await expect(page.locator('main h1').first()).toContainText(headliner.slice(0, 20));
  });
});

test.describe('Row menu, touch', () => {
  test.use({
    viewport: { width: 1366, height: 900 },
    hasTouch: true,
    isMobile: false,
  });

  test('tapping the row opens the show and never a menu', async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await page.goto('/shows?view=past');
    const row = page.locator('.show-row').first();
    await expect(row).toBeVisible();
    await row.locator('.show-row__date').tap();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/shows\/[0-9a-f-]+/);
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  test('no menu on tapping the row; a More button opens a sheet with the same items', async ({
    page,
  }) => {
    await loginAndSeedAsWorker(page);
    await page.goto('/shows?view=past');
    await expect(page.locator('.show-row').first()).toBeVisible();
    const more = page.getByRole('button', { name: /^More actions for/ }).first();
    await expect(more).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(0);

    await more.tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
    await expect(dialog.getByRole('menuitem', { name: 'Delete' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(more).toBeFocused();
  });
});
