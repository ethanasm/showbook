import { test, expect } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';
import { gotoSettled } from './helpers/streaming';

/**
 * The seed gives each user 13 past shows (two pages, at 12 a page on a wide
 * window and 10 on a phone) and 7 upcoming ones (one page).
 */
test.describe('Pagination footer layout', () => {
  test.beforeEach(async ({ page }) => {
    await loginAndSeedAsWorker(page);
  });

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    test(`sits below the last row and turns pages from the top at ${viewport.width}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await gotoSettled(page, '/shows?view=past');
      const main = page.getByRole('main');
      const rows = main.locator('a[href^="/shows/"]:visible');
      const footer = main.getByTestId('pagination-footer');
      await expect(footer).toBeVisible({ timeout: 10_000 });

      const last = (await rows.last().boundingBox())!;
      const pager = (await footer.boundingBox())!;
      expect(pager.y).toBeGreaterThanOrEqual(last.y + last.height);

      await main.getByTestId('pagination-next').click();
      await expect(footer).toContainText('of 13');
      await expect(main.getByTestId('pagination-next')).toBeDisabled();
      expect(await page.locator('#main-content').evaluate((el) => el.scrollTop)).toBe(0);
    });
  }

  test('goes back a page when the last row on it is deleted', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoSettled(page, '/shows?view=past');
    const main = page.getByRole('main');
    const rows = main.locator('a[href^="/shows/"]:visible');
    await main.getByTestId('pagination-next').click();
    await expect(rows).toHaveCount(1);

    page.once('dialog', (dialog) => void dialog.accept());
    await rows.first().click({ button: 'right' });
    await page.getByTestId('context-menu').getByRole('menuitem', { name: 'Delete' }).click();

    await expect(rows).toHaveCount(12);
    await expect(main.getByTestId('pagination-footer')).toHaveCount(0);
  });

  test('is hidden when the list fits on one page', async ({ page }) => {
    await gotoSettled(page, '/shows?view=upcoming');
    const main = page.getByRole('main');
    await expect(main.locator('a[href^="/shows/"]:visible').first()).toBeVisible({ timeout: 10_000 });
    await expect(main.getByTestId('pagination-footer')).toHaveCount(0);
  });
});
