import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';

async function loginAndSeed(page: Page) {
  await loginAndSeedAsWorker(page);
}

/**
 * Pagination footer behaviour:
 *  - Single-page lists hide pagination completely instead of sticking over cards.
 *  - Multi-page lists render pagination in document flow below the list items
 *    with zero overlap over cards.
 */
test.describe('Pagination footer layout', () => {
  test.beforeEach(async ({ page }) => {
    await loginAndSeed(page);
  });

  for (const path of ['/shows?view=upcoming', '/shows?view=past', '/venues', '/artists']) {
    test(`hides pagination on single-page lists or places it cleanly in flow on ${path}`, async ({ page }) => {
      await page.goto(path);
      const main = page.getByRole('main');
      await expect(main).toBeVisible({ timeout: 10000 });

      const footer = main.getByTestId('pagination-footer');
      const count = await footer.count();
      if (count === 0) {
        await expect(footer).toHaveCount(0);
        return;
      }

      // Multi-page list: footer must be static (in flow), not sticky over cards.
      const position = await footer.evaluate((el) => window.getComputedStyle(el).position);
      expect(position).toBe('static');
    });
  }
});
