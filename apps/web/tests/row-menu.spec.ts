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
