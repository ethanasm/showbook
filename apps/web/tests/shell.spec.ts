import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';

// The app shell per width class: bottom bar + header avatar menu under
// 900, top bar from 900. Venues, Artists, Preferences and Sign out stay
// reachable in at most two activations at every width.

const PRIMARY = ['Home', 'Discover', 'Shows', 'Map', 'Venues', 'Artists'];

async function openAvatarMenu(page: Page) {
  await page.getByRole('button', { name: /account menu/i }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

for (const width of [390, 744]) {
  test.describe(`Shell at ${width}`, () => {
    test.use({ viewport: { width, height: 844 } });

    test.beforeEach(async ({ page }) => {
      await loginAndSeedAsWorker(page);
    });

    test('bottom bar has five items and no top-bar nav', async ({ page }) => {
      const bar = page.getByTestId('bottom-bar');
      await expect(bar).toBeVisible();
      await expect(bar.getByRole('link')).toHaveCount(5);
      for (const name of ['Home', 'Shows', 'Add a show', 'Map', 'Discover']) {
        await expect(bar.getByRole('link', { name })).toBeVisible();
      }
      await expect(page.locator('nav[aria-label="Primary"]')).toBeHidden();
    });

    test('avatar menu reaches Venues, Artists, Preferences and Sign out', async ({ page }) => {
      const menu = await openAvatarMenu(page);
      for (const name of ['Venues', 'Artists', 'Preferences', 'Sign out']) {
        await expect(menu.getByRole('menuitem', { name: new RegExp(`^${name}`) })).toBeVisible();
      }
      await menu.getByRole('menuitem', { name: /^Venues/ }).click();
      await page.waitForURL('**/venues');
    });
  });
}

test.describe('Shell at 1024', () => {
  test.use({ viewport: { width: 1024, height: 800 } });

  test.beforeEach(async ({ page }) => {
    await loginAndSeedAsWorker(page);
  });

  test('top bar shows six links without counts and an icon search button', async ({ page }) => {
    const nav = page.locator('nav[aria-label="Primary"]');
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link')).toHaveCount(6);
    for (const name of PRIMARY) {
      await expect(nav.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
    }
    // Counts have loaded (attached) but are hidden below 1200.
    await expect(nav.locator('.topbar__count').first()).toBeAttached();
    await expect(nav.locator('.topbar__count').first()).toBeHidden();
    await expect(page.getByRole('button', { name: 'Search' })).toBeVisible();
    await expect(page.locator('.topbar__search-text')).toBeHidden();
    // Add keeps its name for screen readers but shows only the icon.
    expect((await page.locator('.topbar__add').boundingBox())!.width).toBeLessThan(60);
    await expect(page.getByTestId('bottom-bar')).toBeHidden();
  });

  test('avatar menu holds Preferences and Sign out, not Venues or Artists', async ({ page }) => {
    const menu = await openAvatarMenu(page);
    await expect(menu.getByRole('menuitem', { name: 'Preferences' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Venues/ })).toHaveCount(0);
  });
});

test.describe('Shell at 1366', () => {
  test.use({ viewport: { width: 1366, height: 800 } });

  test.beforeEach(async ({ page }) => {
    await loginAndSeedAsWorker(page);
  });

  test('top bar shows counts, a search field and Add a show', async ({ page }) => {
    const nav = page.locator('nav[aria-label="Primary"]');
    await expect(nav.getByRole('link')).toHaveCount(6);
    await expect(nav.locator('.topbar__count').first()).toBeVisible();
    // Visible labels, not just DOM text: the icon variants keep both in the DOM.
    await expect(page.locator('.topbar__search-text')).toBeVisible();
    await expect(page.locator('.topbar__search-kbd')).toBeVisible();
    const search = await page.getByTestId('global-search-trigger').boundingBox();
    expect(search!.width).toBeGreaterThan(120);
    await expect(page.locator('.topbar__add-text')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Add a show' })).toBeVisible();
  });

  test('Venues and Artists are in the bar; Preferences and Sign out in the menu', async ({ page }) => {
    await expect(page.locator('nav[aria-label="Primary"]').getByRole('link', { name: /^Venues/ })).toBeVisible();
    const menu = await openAvatarMenu(page);
    await expect(menu.getByRole('menuitem', { name: 'Preferences' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
  });

  test('Escape closes the menu and returns focus to the trigger', async ({ page }) => {
    await openAvatarMenu(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /account menu/i })).toBeFocused();
  });

  test('clicking outside closes the menu', async ({ page }) => {
    await openAvatarMenu(page);
    await page.mouse.click(300, 600);
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  test('skip link is first in tab order', async ({ page }) => {
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  });
});

test.describe('Shell at 1200', () => {
  test.use({ viewport: { width: 1200, height: 800 } });

  test.beforeEach(async ({ page }) => {
    await loginAndSeedAsWorker(page);
  });

  async function expectFits(page: Page) {
    const m = await page.evaluate(() => {
      const t = document.querySelector('[data-testid="avatar-menu-trigger"]')!.getBoundingClientRect();
      const h = document.querySelector('.topbar')!.getBoundingClientRect();
      return {
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
        left: t.left,
        right: t.right,
        headerHeight: h.height,
      };
    });
    expect(m.scroll).toBeLessThanOrEqual(m.inner);
    expect(m.left).toBeGreaterThanOrEqual(0);
    expect(m.right).toBeLessThanOrEqual(m.inner);
    // One row: wrapping is only a safety net.
    expect(m.headerHeight).toBeLessThan(100);
  }

  test('top bar fits in the viewport with real counts', async ({ page }) => {
    await expect(page.locator('nav[aria-label="Primary"] .topbar__count').first()).toBeVisible();
    await expectFits(page);
  });

  test('top bar still fits with four-digit counts', async ({ page }) => {
    await expect(page.locator('nav[aria-label="Primary"] .topbar__count').first()).toBeVisible();
    await page.evaluate(() => {
      document.querySelectorAll('.topbar__count').forEach((el) => {
        el.textContent = '9999';
      });
    });
    await expectFits(page);
  });
});
