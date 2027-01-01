import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';
import { gotoSettled } from './helpers/streaming';

// On a phone the sort chips scroll sideways. The active one, with its arrow,
// has to be readable without scrolling: Artists opens on the last chip.

// Each test sets its own width, so the mobile project would only repeat them.
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-dark', 'sets its own viewports');
});

async function expectActiveInView(page: Page, field: string, dir: 'asc' | 'desc') {
  const chip = page.locator('.cat-sortbar [data-sort-active]');
  await expect(chip).toHaveAttribute('data-testid', `sort-header-${field}`);
  await expect(chip).toHaveAttribute('data-sort-active', dir);
  await expect
    .poll(async () => {
      const box = (await chip.boundingBox())!;
      return box.x >= 0 && box.x + box.width <= page.viewportSize()!.width;
    })
    .toBe(true);
}

for (const width of [320, 390]) {
  test(`the active sort stays in view at ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await loginAndSeedAsWorker(page);

    await gotoSettled(page, '/artists');
    await expectActiveInView(page, 'lastSeen', 'desc');
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // By keyboard, to the first chip and back to the last.
    const chip = (field: string) => page.locator('.cat-sortbar').getByTestId(`sort-header-${field}`);
    await chip('name').press('Enter');
    await expectActiveInView(page, 'name', 'asc');
    await chip('name').focus();
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expectActiveInView(page, 'lastSeen', 'desc');
    await expect(chip('lastSeen')).toBeFocused();

    // A second tap lands on the same chip and turns the order round.
    const before = await chip('lastSeen').boundingBox();
    await chip('lastSeen').click();
    await expectActiveInView(page, 'lastSeen', 'asc');
    expect(await chip('lastSeen').boundingBox()).toEqual(before);

    await gotoSettled(page, '/venues');
    await chip('future').click();
    await expectActiveInView(page, 'future', 'desc');
  });
}

test('turning the order round brings a half-hidden chip into view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAndSeedAsWorker(page);
  await gotoSettled(page, '/artists');
  await expectActiveInView(page, 'lastSeen', 'desc');
  const bar = page.locator('.cat-sortbar');
  await bar.evaluate((el) => { el.scrollLeft = 0; });
  const box = (await bar.locator('[data-sort-active]').boundingBox())!;
  expect(box.x + box.width).toBeGreaterThan(390);
  // By position: a locator click would scroll the chip into view itself.
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await expectActiveInView(page, 'lastSeen', 'asc');
});

test('the active sort is in view when the window gets narrower', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAndSeedAsWorker(page);
  await gotoSettled(page, '/artists');
  await expect(page.locator('.cat-sortbar')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectActiveInView(page, 'lastSeen', 'desc');
});
