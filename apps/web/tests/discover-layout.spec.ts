import { test, expect, type Locator, type Page } from '@playwright/test';
import { loginAndSeedAsWorker, loginAsEmptyWorker } from './helpers/auth';
import { discoverAction, openFilters, searchDiscover } from './helpers/discover';

// Datebook Discover (Task 2.2): the row layout at each width, and every
// control from the old screen reachable at compact, medium and wide.
//
// Seed (worker user): followed venues plus New York / Brooklyn regions; the
// Hamilton run started three days ago and is the one production. Bon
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

  // The search placeholder must fit at any width where search and
  // Filters share a line.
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

      // Page actions, in one menu.
      for (const name of [/^Following/, /Import from Spotify/, /^Refresh$/]) {
        await expect((await discoverAction(page, name)).first()).toBeVisible();
      }
      await page.keyboard.press('Escape');

      // Day strip
      const strip = page.getByRole('group', { name: 'Filter by date' });
      await expect(strip.getByRole('button', { name: 'All dates' })).toBeVisible();
      await expect(strip.locator('button.discover-day')).toHaveCount(5);
      await expect(page.getByRole('button', { name: 'Pick a date' })).toBeVisible();

      // Filters, search, sort
      await openFilters(page);
      for (const filter of ['new', 'venues', 'artists', 'regions']) {
        await expect(page.getByTestId(`discover-filter-${filter}`)).toBeVisible();
      }
      await expect(page.getByTestId('discover-sort')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('discover-filters-panel')).toHaveCount(0);
      if (width < 600) await expect(page.getByTestId('discover-search-input')).toHaveCount(0);
      await searchDiscover(page, 'Bon Iver');

      // Rows: Watch inline. The rest is in the row menu, or below 900 in the
      // sheet the whole row opens.
      const row = page.locator('.discover-row', { hasText: 'Bon Iver' });
      await expect(row.getByRole('button', { name: 'Watch' })).toBeVisible();
      // A visible label at every width: no bare icon buttons on rows.
      await expect(row.locator('.discover-watch-btn__label')).toBeVisible();
      let actions: Locator;
      if (width >= 900) {
        await row.hover();
        actions = page.locator('.dbk-rm', { has: row }).getByRole('menu');
      } else {
        await expect(page.getByRole('button', { name: /^More actions for/ })).toHaveCount(0);
        await row.click({ position: { x: 20, y: 20 } });
        actions = page.getByRole('dialog', { name: 'Bon Iver' });
        await expect(actions.getByTestId('discover-details')).toContainText('Madison Square Garden');
      }
      await expect(actions).toBeVisible();
      for (const item of ['Add to calendar', 'Get tickets', 'Go to venue']) {
        await expect(actions.getByText(item)).toBeVisible();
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

  for (const width of [900, 1200, 1280, 1440]) {
    test(`a row's menu leaves Watch clickable at ${width}, whatever the venue is called`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openDiscover(page);
      const row = page.locator('.discover-row', { hasText: 'Bon Iver' });
      const watch = row.getByRole('button', { name: 'Watch' });
      await watch.hover();
      const menu = page.locator('.dbk-rm', { has: row }).getByRole('menu');
      await expect(menu).toBeVisible();
      await menu.locator('.dbk-pop__hint').evaluateAll((hints) => {
        for (const hint of hints) hint.textContent = 'San Francisco Playhouse at the Kensington Park Hotel';
      });
      const left = (await watch.boundingBox())!.x;
      // What is drawn, words included: they could run out of their own box.
      const rights = await menu.getByRole('menuitem').evaluateAll((items) =>
        items.map((item) => {
          const words = document.createRange();
          words.selectNodeContents(item);
          return Math.max(item.getBoundingClientRect().right, words.getBoundingClientRect().right);
        }),
      );
      expect(rights.length).toBeGreaterThanOrEqual(4);
      expect(Math.max(...rights)).toBeLessThanOrEqual(left);
      await watch.click({ trial: true });
    });
  }

  test('the sale status has its own column, and folds under the venue on a phone', async ({ page }) => {
    const row = page.locator('.discover-row', { hasText: 'Bon Iver' });
    const place = async (selector: string) => {
      const at = row.locator(selector);
      await expect(at).toBeVisible();
      return (await at.boundingBox())!;
    };
    await page.setViewportSize({ width: 1366, height: 900 });
    await openDiscover(page);
    await expect(row.locator('.discover-row__meta')).toHaveText('On sale · Concert');
    const main = await place('.discover-row__main');
    expect((await place('.discover-row__meta')).x).toBeGreaterThanOrEqual(main.x + main.width);

    await page.setViewportSize({ width: 390, height: 844 });
    // The phone's row, which opens its details, is in.
    await expect(row.locator('.discover-row__open')).toBeVisible();
    const venue = await place('.discover-row__venue');
    const meta = await place('.discover-row__meta');
    expect(meta.x).toBe(venue.x);
    expect(meta.y).toBeGreaterThanOrEqual(venue.y + venue.height);
  });

  test('five whole rows fit on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDiscover(page);
    const bar = (await page.locator('.app-shell__bottom-bar').boundingBox())!;
    const bottoms = await page.$$eval('.discover-row', (rows) => rows.map((r) => r.getBoundingClientRect().bottom));
    expect(bottoms.filter((bottom) => bottom <= bar.y).length).toBeGreaterThanOrEqual(5);
  });

  test('the filters open over the list, not under the bar', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 600 });
    await openDiscover(page);
    await openFilters(page);
    const covered = await page.getByTestId('discover-filters-panel').evaluate((panel) => {
      const box = panel.getBoundingClientRect();
      return [0.1, 0.3, 0.5, 0.9].filter(
        (at) => !panel.contains(document.elementFromPoint(box.x + 20, box.y + box.height * at)),
      );
    });
    expect(covered).toEqual([]);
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
    const widths = await page.$$eval('.discover-row__main', (cells) =>
      cells.map((c) => c.getBoundingClientRect().width),
    );
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(100);
  });

  test('productions come first, then one section per day', async ({ page }) => {
    await openDiscover(page);
    const titles = page.locator('.discover-day-section__title');
    await expect(titles.first()).toHaveText(/^Productions\s*Multiple dates$/);
    const productions = page.locator('.discover-day-section').first();
    await expect(productions.locator('.discover-row')).toHaveCount(1);
    await expect(productions).toContainText('Hamilton');
    await expect(titles.nth(1)).toHaveText(/^\w{3}, \w{3} \d+, \d{4}$/);
  });

  test('a day leaves only what is on then, and the calendar reaches any other', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openDiscover(page);
    const all = await page.locator('.discover-row').count();
    const strip = page.getByRole('group', { name: 'Filter by date' });
    const day = strip.locator('button.discover-day').nth(1);
    await day.click();
    await expect(day).toHaveAttribute('aria-pressed', 'true');
    // Hamilton plays every night.
    await expect(page.locator('.discover-day-section')).toHaveCount(1);
    await expect(page.locator('.discover-row')).toHaveCount(1);
    await expect(page.locator('.discover-row')).toContainText('Hamilton');
    await expect(page.getByRole('status').filter({ hasText: /^1 show on / })).toBeAttached();

    // Alvvays is a week out, past the days on the strip.
    const week = await page.evaluate(() => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + 7);
      return d.toISOString().slice(0, 10);
    });
    await page.getByTestId('discover-day-picker').evaluate((el, value) => {
      const input = el as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, week);
    await expect(page.locator('.discover-row', { hasText: 'Alvvays' })).toBeVisible();
    await expect(page.locator('.discover-row', { hasText: 'Bon Iver' })).toHaveCount(0);
    await expect(strip.locator('[aria-pressed="true"]')).toContainText(String(Number(week.slice(8))));

    // Nothing then says so, and offers the way back.
    await page.getByTestId('discover-day-picker').evaluate((el) => {
      const input = el as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '2099-01-01');
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.getByText('Nothing on Thu, Jan 1, 2099')).toBeVisible();
    await page.getByRole('button', { name: 'Show all dates' }).click();
    await expect(page.locator('.discover-row')).toHaveCount(all);
    await expect(strip.getByRole('button', { name: 'All dates' })).toBeFocused();
  });

  test('a picked day is in the address, and Back returns to it', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openDiscover(page);
    const strip = page.getByRole('group', { name: 'Filter by date' });
    const day = strip.locator('button.discover-day').nth(1);
    await day.click();
    await expect(page).toHaveURL(/[?&]day=\d{4}-\d{2}-\d{2}/);
    await expect(page.locator('.discover-row')).toHaveCount(1);
    // The Filters counts are of that day too.
    const newYork = (await openFilters(page, 'regions')).locator('label', { hasText: 'New York' });
    await expect(newYork.locator('.discover-menu__count')).toHaveText('1 show');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.locator('.discover-row__venue-link').first().click();
    await expect(page).toHaveURL(/\/venues\//);
    await page.goBack();
    await expect(day).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.discover-row')).toHaveCount(1);
    // One that has passed, or isn't a day, is all dates.
    for (const bad of ['2020-01-01', 'soon']) {
      await page.goto(`/discover?day=${bad}`);
      await expect(strip.getByRole('button', { name: 'All dates' })).toHaveAttribute('aria-pressed', 'true');
    }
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

  test('on a phone the header searches this list, and everything when it is empty', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDiscover(page);
    const open = page.getByRole('banner').getByRole('button', { name: /search/i });
    await open.click();
    await expect(page.getByTestId('discover-search-input')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('discover-search-input')).toHaveCount(0);
    await expect(open).toBeFocused();

    // Following nothing, there is no list to search.
    await loginAsEmptyWorker(page);
    await page.goto('/discover');
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('discover-filters')).toHaveCount(0);
    await open.click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('the sort menu replaces the column headers', async ({ page }) => {
    await openDiscover(page);
    await openFilters(page);
    await page.getByTestId('discover-sort').selectOption('headliner:asc');
    await page.keyboard.press('Escape');
    // Any sort but show date is one flat list, no day headings.
    await expect(page.locator('.discover-day-section__title')).toHaveText('All dates');
    // Nothing above the rows gives a date, so each row does.
    for (const row of await page.getByTestId('discover-row').all()) {
      await expect(row.locator('.discover-row__meta')).toHaveText(/^(On sale, )?[A-Z][a-z]{2} \d/);
    }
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
    await (await discoverAction(page, /^Following/)).click();
    const panel = page.getByTestId('discover-following-panel');
    await expect(panel).toHaveAttribute('role', 'complementary');
    await page.getByRole('button', { name: 'Close Following' }).click();
    await expect(panel).toHaveCount(0);

    await page.setViewportSize({ width: 1024, height: 900 });
    await (await discoverAction(page, /^Following/)).click();
    await expect(page.getByRole('dialog', { name: /Following/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId('discover-menu-trigger')).toBeFocused();
  });

  test('Tab stays inside the floating panel at 1024', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await openDiscover(page);
    await (await discoverAction(page, /^Following/)).click();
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
    await (await discoverAction(page, /^Following/)).click();
    const sheet = page.getByRole('dialog', { name: /^Following/ });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId('discover-menu-trigger')).toBeFocused();
  });

  test('Escape in the artist search closes the search, not the panel', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await openDiscover(page);
    await (await discoverAction(page, /^Following/)).click();
    const dialog = page.getByRole('dialog', { name: /Following/ });
    await dialog.getByRole('button', { name: /^Artists/ }).click();
    await dialog.getByRole('button', { name: 'Follow another artist' }).click();
    await expect(dialog.getByLabel('Search artists to follow')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Follow another artist' })).toBeFocused();
  });
});

// The day strip stays pinned under the top bar, so another day is always in
// reach. Compact pins only the strip.
test.describe('Discover pinned day strip', () => {
  test.beforeEach(async ({ page }) => {
    await loginAndSeedAsWorker(page);
  });

  for (const width of [1366, 820, 390] as const) {
    test(`picking a day mid-scroll goes back to the top at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 600 });
      await openDiscover(page);
      const main = page.locator('main');
      await main.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      const strip = page.getByRole('group', { name: 'Filter by date' });
      await expect(strip).toBeInViewport();
      await expect(page.getByRole('heading', { level: 1, name: 'Discover' })).not.toBeInViewport();
      await strip.locator('button.discover-day').nth(1).click();
      await expect(page.locator('.discover-row').first()).toBeInViewport();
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
    await page.getByTestId('discover-search-input').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('button', { name: 'Pick a date' })).toBeFocused();
    expect(await main.evaluate((el) => el.scrollTop)).toBe(before);
  });
});

test.describe('Discover on touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a tap on a row opens its details; Watch says so and can be undone', async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await openDiscover(page);
    const row = page.locator('.discover-row', { hasText: 'Bon Iver' });
    const watch = row.getByRole('button', { name: /^Watch/ });
    await row.scrollIntoViewIfNeeded();
    const box = (await watch.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    await watch.tap();
    await expect(watch).toHaveText('Watching');
    // The label changes in place: the button and the row keep their size.
    expect(await watch.boundingBox()).toEqual(box);
    await expect(page.getByText('Watching Bon Iver')).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(watch).toHaveText('Watch');

    await row.getByText('Bon Iver').tap();
    const sheet = page.getByRole('dialog', { name: 'Bon Iver' });
    await expect(sheet.getByRole('button', { name: /Add to calendar/ })).toBeVisible();
    await expect(sheet.getByRole('link', { name: /Go to venue/ })).toBeVisible();
    // The seed follows the venue, and the region around it.
    const why = (d: Locator) => d.locator('dt', { hasText: 'Why it’s here' }).locator('+ dd');
    await expect(why(sheet)).toHaveText(/venue/i);
    await page.keyboard.press('Escape');
    await page.locator('.discover-row', { hasText: 'Mitski' }).getByText('Mitski').tap();
    await expect(why(page.getByRole('dialog', { name: 'Mitski' }))).toHaveText(/region|near/i);
  });
});

// The seed follows New York (30 mi) and Brooklyn (10 mi), which sits inside
// it: a region means every show in it, overlaps included.
test.describe('Discover filter menus', () => {
  test.beforeEach(async ({ page }) => {
    await loginAndSeedAsWorker(page);
  });

  const countOf = async (row: Locator) =>
    parseInt(await row.locator('.discover-menu__count').innerText(), 10);

  for (const width of WIDTHS) {
    test(`narrows to one region at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openDiscover(page);
      const button = page.getByTestId('discover-filters');
      const menu = await openFilters(page, 'regions');
      await expect(menu).toBeVisible();

      // The whole panel is on screen.
      const box = (await page.getByTestId('discover-filters-panel').boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(900);

      const brooklyn = menu.locator('label', { hasText: 'Brooklyn' });
      const newYork = menu.locator('label', { hasText: 'New York' });
      const inBrooklyn = await countOf(brooklyn);
      expect(inBrooklyn).toBeGreaterThan(0);
      expect(inBrooklyn).toBeLessThanOrEqual(await countOf(newYork));
      await page.screenshot({ path: `test-results/discover-region-menu-${width}.png` });

      await brooklyn.click();
      await expect(page.getByTestId('discover-filter-regions')).toContainText('Brooklyn');
      await page.getByRole('button', { name: `Show ${inBrooklyn} show` }).click();
      await expect(menu).toHaveCount(0);
      await expect(button).toBeFocused();
      await expect(button).toHaveText('Filters1');
      await expect(page.getByTestId('discover-summary')).toContainText('near Brooklyn');
      await expect(page.locator('.discover-row')).toHaveCount(inBrooklyn);
      await page.screenshot({ path: `test-results/discover-region-picked-${width}.png` });

      // A search with no hits here offers to widen it.
      await searchDiscover(page, 'zzz-no-such-show');
      await expect(page.getByText('Nothing near Brooklyn matches')).toBeVisible();
      await page.getByRole('button', { name: 'Search everything' }).click();
      await expect(button).toHaveText('Filters');
      await expect(page).not.toHaveURL(/[?&]region=/);
    });
  }

  test('a region the user no longer follows falls back to everything', async ({ page }) => {
    await page.goto('/discover?tab=near-you&region=not-a-region');
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('discover-filters')).toHaveText('Filters');
  });

  test('the menu works from the keyboard and closes on an outside click', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openDiscover(page);
    const button = page.getByTestId('discover-filters');
    await button.focus();
    await page.keyboard.press('Enter');
    const panel = page.getByTestId('discover-filters-panel');
    await expect(panel.getByRole('checkbox', { name: /^New/ })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('discover-filter-venues')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(panel.getByPlaceholder('Find a venue you follow')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');
    await expect(page.getByTestId('discover-filter-venues')).toContainText('My venues');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(button).toBeFocused();

    await button.click();
    await expect(panel).toBeVisible();
    await page.getByRole('heading', { level: 1, name: 'Discover' }).click();
    await expect(panel).toHaveCount(0);
  });

  test('"Follow another region" opens Following on Regions', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openDiscover(page);
    await openFilters(page, 'regions');
    await page.getByRole('button', { name: 'Follow another region' }).click();
    await expect(page.getByTestId('following-regions')).toBeVisible();
    await expect(page.getByTestId('discover-menu-regions')).toHaveCount(0);
  });
});
