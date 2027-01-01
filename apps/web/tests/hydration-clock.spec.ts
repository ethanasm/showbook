import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';
import { gotoSettled } from './helpers/streaming';

// The server and the browser don't always agree on the date: production runs
// in UTC, so on a US evening the server is already on tomorrow, and on
// December 31 it is already on next year. Anything rendered from the clock has
// to start out the same on both sides, or React throws the server's page away
// (error #418) and the page can fail while it is still streaming in.

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /hydrat|#4\d\d/i.test(msg.text())) errors.push(msg.text());
  });
  return errors;
}

function yearsFromNow(years: number): Date {
  const d = new Date();
  d.setFullYear(d.getFullYear() + years);
  return d;
}

/** Opens a page and waits until React is done with it, so its errors are in. */
async function openPage(page: Page, url: string): Promise<void> {
  await gotoSettled(page, url);
  await page.waitForLoadState('networkidle');
}

const ROUTES = ['/shows?view=upcoming', '/shows?view=past', '/map', '/home', '/discover', '/artists', '/venues'];

// A year either way moves the footer's year, the Past list's year chips and
// which shows count as past, whatever day the test runs on.
for (const [name, offset] of [['behind', -1], ['ahead of', 1]] as const) {
  test(`pages hydrate when the browser is a year ${name} the server`, async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await page.clock.setFixedTime(yearsFromNow(offset));
    const errors = collectErrors(page);

    for (const route of ROUTES) {
      await openPage(page, route);
      await expect(page.locator('.site-footer__year')).toHaveText(`v1 · ${new Date().getFullYear()}`);
      expect.soft(errors.splice(0), route).toEqual([]);
    }
  });
}

test('the map still filters when the browser is a year behind', async ({ page }) => {
  await loginAndSeedAsWorker(page);
  await page.clock.setFixedTime(yearsFromNow(-1));
  const errors = collectErrors(page);
  await openPage(page, '/map');
  const upcoming = page.getByRole('button', { name: /^Upcoming/ }).first();
  await upcoming.click();
  await expect(upcoming).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});
