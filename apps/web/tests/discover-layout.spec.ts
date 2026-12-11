import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';

// Datebook Discover (Task 2.2): the row layout at each width, and every
// control from the old screen reachable at compact, medium and wide.
//
// Seed (worker user): followed venues plus New York / Brooklyn regions; the
// Hamilton run started three days ago, so it sits in today's section. Bon
// Iver and Alvvays carry ticket links; Trevor Noah does not.

async function openDiscover(page: Page) {
  await page.goto('/discover');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.discover-row').first()).toBeVisible({ timeout: 15_000 });
}

const WIDTHS = [390, 820, 1366] as const;

test.describe('Discover layout', () => {
  test.beforeEach(async ({ page }) => {
    await loginAndSeedAsWorker(page);
  });

  for (const width of WIDTHS) {
    test(`every control is reachable at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openDiscover(page);

      // Header actions
      await expect(page.getByRole('button', { name: /^Following/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /Import from Spotify/ }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: /^Refresh$/ })).toBeVisible();

      // Day strip
      await expect(page.getByRole('group', { name: 'Jump to a day' })).toBeVisible();
      await expect(page.getByRole('button', { name: /^Today/ })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Pick a date' })).toBeVisible();

      // Filters, search, sort
      for (const chip of ['all', 'new', 'venues', 'artists', 'near-you']) {
        await expect(page.getByTestId(`discover-filter-${chip}`)).toBeAttached();
      }
      await expect(page.getByTestId('discover-search-input')).toBeVisible();
      await expect(page.getByTestId('discover-sort')).toBeVisible();

      // Rows: Watch inline, the rest in the row menu
      const row = page.locator('.dbk-rm', { hasText: 'Bon Iver' }).first();
      await expect(row.getByRole('button', { name: /^Watch/ })).toBeVisible();
      // A visible label at every width: no bare icon buttons on rows.
      await expect(row.locator('.discover-watch-btn__label')).toBeVisible();
      await row.hover();
      const menu = row.getByRole('menu');
      await expect(menu).toBeVisible();
      for (const item of ['Add to calendar', 'Get tickets', 'Go to venue']) {
        await expect(menu.getByRole('menuitem', { name: new RegExp(item) })).toBeVisible();
      }

      // No horizontal page scroll
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  test('wide: on sale has its own column; medium folds it into the row text', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openDiscover(page);
    const onsale = page.locator('.discover-row', { hasText: 'Bon Iver' }).locator('.discover-row__onsale-cell');
    await expect(onsale).toBeVisible();
    await expect(onsale).toContainText('On sale');

    await page.setViewportSize({ width: 820, height: 900 });
    await expect(onsale).toBeHidden();
    await expect(
      page.locator('.discover-row', { hasText: 'Bon Iver' }).locator('.discover-row__meta-status'),
    ).toBeVisible();
  });

  test('Watch buttons share one right edge across rows', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openDiscover(page);
    const rights = await page.$$eval('.discover-watch-btn', (btns) =>
      btns.map((b) => b.getBoundingClientRect().right),
    );
    expect(rights.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...rights) - Math.min(...rights)).toBeLessThan(1);
  });

  test('headliner cell is wide enough for typical names at 1280', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openDiscover(page);
    const widths = await page.$$eval('.discover-row__headliner-cell', (cells) =>
      cells.map((c) => c.getBoundingClientRect().width),
    );
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(100);
  });

  test('rows fall into day sections, and the day strip jumps to one', async ({ page }) => {
    await openDiscover(page);
    const today = page.locator('.discover-day-section__title').first();
    await expect(today).toContainText('Today');
    await page.getByRole('button', { name: /^Today/ }).click();
    await expect(page.getByRole('button', { name: /^Today/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(today).toBeInViewport();
  });

  test('the sort menu replaces the column headers', async ({ page }) => {
    await openDiscover(page);
    await page.getByTestId('discover-sort').selectOption('headliner:asc');
    // Any sort but show date is one flat list, no day headings.
    await expect(page.locator('.discover-day-section__title')).toHaveCount(0);
    const names = await page.locator('.discover-row__headliner').allInnerTexts();
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    expect(names).toEqual(sorted);
  });

  test('the Following panel sits beside the list at 1366 and over it at 1024', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openDiscover(page);
    await page.getByRole('button', { name: /^Following/ }).click();
    const panel = page.getByTestId('discover-following-panel');
    await expect(panel).toHaveAttribute('role', 'complementary');
    await page.getByRole('button', { name: 'Close Following' }).click();
    await expect(panel).toHaveCount(0);

    await page.setViewportSize({ width: 1024, height: 900 });
    await page.getByRole('button', { name: /^Following/ }).click();
    await expect(page.getByRole('dialog', { name: /Following/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Following/ })).toBeFocused();
  });
});

test.describe('Discover on touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('rows have a More button that opens the actions sheet', async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await openDiscover(page);
    const more = page.getByRole('button', { name: 'More actions for Bon Iver' });
    await expect(more).toBeVisible();
    const box = await more.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await more.click();
    const sheet = page.getByRole('dialog', { name: 'Bon Iver' });
    await expect(sheet.getByRole('menuitem', { name: /Add to calendar/ })).toBeVisible();
    await expect(sheet.getByRole('menuitem', { name: /Go to venue/ })).toBeVisible();
  });
});
