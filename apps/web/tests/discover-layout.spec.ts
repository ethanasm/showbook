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

  // The search placeholder must fit at any width where the chips, search
  // and sort share space (it used to clip to "Search announcemer").
  for (const width of [600, 700, 820, 1024, 1366]) {
    test(`search placeholder is not clipped at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openDiscover(page);
      const fits = await page.getByTestId('discover-search-input').evaluate((el) => {
        const input = el as HTMLInputElement;
        const style = getComputedStyle(input);
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const text = ctx.measureText(input.placeholder).width;
        return { text: Math.ceil(text), box: input.clientWidth };
      });
      expect(fits.box).toBeGreaterThanOrEqual(fits.text);
    });
  }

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

      // Rows: Watch inline, the rest in the row menu (below 900 the whole
      // card links to the artist page; the venue link moves into the menu)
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

      // No horizontal page scroll. html and body clip overflow-x, so read
      // body's own scrollWidth too.
      const overflow = await page.evaluate(
        () =>
          Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) -
          window.innerWidth,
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

  test('the on-sale date stays on the row when the Following panel narrows the list', async ({ page }) => {
    // 1280 with the panel open leaves the list under 900, so the on-sale
    // column folds away; its date moves into the row's meta line.
    await page.setViewportSize({ width: 1280, height: 900 });
    await openDiscover(page);
    await page.getByRole('button', { name: /^Following/ }).click();
    await expect(page.getByTestId('discover-following-panel')).toBeVisible();
    // Trevor Noah is announced with no sale date yet.
    const row = page.locator('.discover-row', { hasText: 'Trevor Noah' });
    await expect(row.locator('.discover-row__onsale-cell')).toBeHidden();
    await expect(row.locator('.discover-row__meta-sale')).toHaveText(/sale date not announced/);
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

  test('jumping to a day with no shows lands on the next day that has some', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openDiscover(page);
    // Tomorrow: the seed has nothing until Alvvays a week out (the Hamilton
    // run is filed under today, the night it is on).
    const tomorrow = page.getByRole('group', { name: 'Jump to a day' }).getByRole('button').nth(1);
    await tomorrow.click();
    await expect(tomorrow).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('status').filter({ hasText: /Nothing in this list on/ })).toBeVisible();
    const focused = page.locator('.discover-day-section__title:focus');
    await expect(focused).toBeInViewport();
    await expect(focused).not.toContainText('Today');
    const section = page.locator('.discover-day-section', { has: focused });
    await expect(section).toContainText('Alvvays');

    // A new filter clears the pressed day and its message.
    await page.getByTestId('discover-filter-venues').click();
    await expect(tomorrow).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('status').filter({ hasText: /Nothing in this list on/ })).toHaveCount(0);
  });

  test('a row menu opens from the keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openDiscover(page);
    const row = page.locator('.dbk-rm', { hasText: 'Bon Iver' }).first();
    // Focus on the row's first link (artist or venue) is what opens it.
    await row.getByRole('link').first().focus();
    await expect(row.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Shift+F10');
    await expect(row.getByRole('menuitem').first()).toBeFocused();
  });

  test('the sort menu replaces the column headers', async ({ page }) => {
    await openDiscover(page);
    await page.getByTestId('discover-sort').selectOption('headliner:asc');
    // Any sort but show date is one flat list, no day headings.
    await expect(page.locator('.discover-day-section__title')).toHaveCount(0);
    // The name link or text only: the "New" tag sits beside it.
    const names = await page
      .locator('.discover-row__headliner-link, .discover-row__headliner-text')
      .allInnerTexts();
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

  test('Tab stays inside the floating panel at 1024', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await openDiscover(page);
    await page.getByRole('button', { name: /^Following/ }).click();
    const dialog = page.getByRole('dialog', { name: /Following/ });
    await expect(dialog).toBeVisible();
    for (const key of ['Tab', 'Shift+Tab']) {
      for (let i = 0; i < 16; i += 1) {
        await page.keyboard.press(key);
        expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      }
    }
  });

  test('the sheet at 820 closes on Escape and hands focus back', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 900 });
    await openDiscover(page);
    await page.getByRole('button', { name: /^Following/ }).click();
    const sheet = page.getByRole('dialog', { name: /^Following/ });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Following/ })).toBeFocused();
  });

  test('Escape in the artist search closes the search, not the panel', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await openDiscover(page);
    await page.getByRole('button', { name: /^Following/ }).click();
    const dialog = page.getByRole('dialog', { name: /Following/ });
    await dialog.getByRole('button', { name: /^Artists/ }).click();
    await dialog.getByRole('button', { name: 'Follow another artist' }).click();
    await expect(dialog.getByLabel('Search artists to follow')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Follow another artist' })).toBeFocused();
  });
});

// The day strip and chips stay pinned under the top bar, so after a jump
// the strip is still in reach and the day heading sits just below the
// pinned area, not underneath it. Compact pins only the strip and chips.
// The heading can only reach the top if a viewport's worth of rows follows
// the jumped-to day: the worker seed has about eight sections past today+6,
// enough at these sizes.
test.describe('Discover pinned day strip', () => {
  test.beforeEach(async ({ page }) => {
    await loginAndSeedAsWorker(page);
  });

  for (const width of [1366, 820, 390] as const) {
    test(`a day jump keeps the strip in view at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await openDiscover(page);

      const days = page.getByRole('group', { name: 'Jump to a day' }).locator('button.discover-day:visible');
      await days.last().click();

      const heading = page.locator('.discover-day-section__title:focus');
      await expect(heading).toBeVisible();
      await expect(page.getByRole('group', { name: 'Jump to a day' })).toBeInViewport();

      const pinnedBottom = await page.evaluate(() => {
        const sel = window.innerWidth < 600 ? '.discover-filters' : '[data-testid="discover-pinned"]';
        return document.querySelector(sel)!.getBoundingClientRect().bottom;
      });
      const headingTop = (await heading.boundingBox())!.y;
      expect(headingTop).toBeGreaterThanOrEqual(pinnedBottom);
      expect(headingTop - pinnedBottom).toBeLessThanOrEqual(24);
      // The list really scrolled: the title row is out of view.
      await expect(page.getByRole('heading', { level: 1, name: 'Discover' })).not.toBeInViewport();
    });
  }

  test('tabbing through the pinned bar mid-scroll does not scroll the list', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 600 });
    await openDiscover(page);
    const main = page.locator('main');
    await main.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const before = await main.evaluate((el) => el.scrollTop);
    expect(before).toBeGreaterThan(200);
    await page.getByTestId('discover-filter-all').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('discover-filter-venues')).toBeFocused();
    expect(await main.evaluate((el) => el.scrollTop)).toBe(before);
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
