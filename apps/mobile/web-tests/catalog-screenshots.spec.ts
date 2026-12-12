import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG_ROUTES, WIDTHS, mockCatalogTrpc, seedSession } from './catalog-fixtures';

// Before/after capture for the catalog screens (Venues, Artists, Songs,
// Search) at phone, iPad portrait and iPad landscape widths in both
// themes. Opt-in: set CATALOG_CAPTURE_DIR to the output folder. Files are
// named <screen>-<theme>-<width>.png.

const OUT_DIR = process.env.CATALOG_CAPTURE_DIR;

test.describe('catalog screenshots', () => {
  test.skip(!OUT_DIR, 'set CATALOG_CAPTURE_DIR to capture');

  for (const scheme of ['light', 'dark'] as const) {
    for (const size of WIDTHS) {
      test.describe(`${scheme} ${size.label}`, () => {
        test.use({ colorScheme: scheme, viewport: { width: size.width, height: size.height } });
        for (const route of CATALOG_ROUTES) {
          test(route.name, async ({ page }) => {
            mkdirSync(OUT_DIR!, { recursive: true });
            await seedSession(page);
            await mockCatalogTrpc(page);
            await page.goto(route.path);
            if (route.search) {
              const field = page.getByLabel('Search query').first();
              await field.fill(route.search);
            }
            await expect(page.getByText(route.ready).first()).toBeVisible({ timeout: 20_000 });
            await page.waitForTimeout(600);
            await page.screenshot({
              path: join(OUT_DIR!, `${route.name}-${scheme}-${size.label}.png`),
              fullPage: true,
            });
          });
        }
      });
    }
  }
});
