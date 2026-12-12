import { test, expect } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';
import { gotoSettled } from './helpers/streaming';

// One Shows screen (2026-12 declutter): /upcoming and /logbook redirect to
// /shows?view=…, and the Upcoming | Past toggle only rewrites the URL.

test.describe('Shows screen', () => {
  test('old routes redirect to the matching view', async ({ page }) => {
    await loginAndSeedAsWorker(page);

    await page.goto('/upcoming');
    await expect(page).toHaveURL(/\/shows\?view=upcoming$/);

    // The query string survives the redirect: the importer opens (and then
    // strips ?import= from the URL).
    await page.goto('/logbook?import=setlistfm');
    await expect(page).toHaveURL(/\/shows\?view=past/);
    await expect(page.getByText('Import from setlist.fm')).toBeVisible({ timeout: 15_000 });
  });

  test('the toggle switches views without a navigation', async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await gotoSettled(page, '/shows?view=upcoming');
    const segment = page.getByTestId('shows-segment');
    const upcoming = segment.getByRole('button', { name: /Upcoming/ });
    const past = segment.getByRole('button', { name: /Past/ });
    await expect(upcoming).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });

    // A navigation would be a document load or a non-prefetch RSC fetch.
    // Link prefetches for rows scrolling into view are expected and carry
    // the next-router-prefetch header, so they don't count.
    let documentRequests = 0;
    page.on('request', (req) => {
      const headers = req.headers();
      const rscNavigation = headers['rsc'] === '1' && !headers['next-router-prefetch'];
      if (req.resourceType() === 'document' || rscNavigation) documentRequests += 1;
    });

    await past.click();
    await expect(page).toHaveURL(/\/shows\?view=past$/);
    await expect(past).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.show-row').first()).toBeVisible();

    await upcoming.click();
    await expect(page).toHaveURL(/\/shows\?view=upcoming$/);
    await expect(upcoming).toHaveAttribute('aria-pressed', 'true');
    expect(documentRequests).toBe(0);
  });

  test('past year chips never offer a year still to come', async ({ page }) => {
    // The seed's upcoming shows run up to four months out, so late in the
    // year they land in next year. Those years used to show up as Past
    // chips with nothing behind them.
    await loginAndSeedAsWorker(page);
    await gotoSettled(page, '/shows?view=past');
    const chips = page.getByTestId('logbook-year-filter').getByRole('button');
    await expect(chips.first()).toBeVisible({ timeout: 15_000 });
    const thisYear = new Date().getFullYear();
    const years = (await chips.allInnerTexts())
      .map((t) => Number(t.trim()))
      .filter((n) => Number.isInteger(n) && n > 1900);
    expect(years.length).toBeGreaterThan(0);
    for (const y of years) expect(y).toBeLessThanOrEqual(thisYear);
  });
});
