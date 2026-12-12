import { test, expect, type Locator, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';

// The one-feed Discover page: filter chips over a single list, a reason chip
// and "New" marker per row, and follow management in the Following panel.
//
// Seed (worker user): follows Madison Square Garden, Brooklyn Steel, The
// Beacon Theatre and Radio City; regions New York + Brooklyn; no artists.
// Irving Plaza / Comedy Cellar announcements are nearby-but-not-followed, so
// they reach the feed through the regions. The digest snapshot holds the
// first six followed-venue announcements by date.

async function openDiscover(page: Page, path = '/discover') {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.discover-row').first()).toBeVisible({ timeout: 15_000 });
}

async function openFollowingPanel(page: Page) {
  await page.getByRole('button', { name: /^Following/ }).click();
  const panel = page.getByTestId('discover-following-panel');
  await expect(panel).toBeVisible();
  return panel;
}

// The panel shows one list at a time behind a Venues / Artists / Regions
// segmented control (venues first).
async function showSection(panel: Locator, name: 'Venues' | 'Artists' | 'Regions') {
  await panel.getByRole('button', { name: new RegExp(`^${name}`) }).click();
}

test.describe('Discover one feed', () => {
  test.beforeEach(async ({ page }) => {
    await loginAndSeedAsWorker(page);
  });

  test('shows filter chips, no tabs, and daily-digest copy', async ({ page }) => {
    await openDiscover(page);
    for (const name of ['All', 'New', 'Venues', 'Artists', 'Near you']) {
      await expect(page.getByTestId(`discover-filter-${name === 'Near you' ? 'near-you' : name.toLowerCase()}`)).toBeVisible();
    }
    await expect(page.getByTestId('discover-filter-all')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/daily digest · 08:00 ET/).first()).toBeVisible();
    await expect(page.getByText(/weekly Monday digest/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Followed venues/i })).toHaveCount(0);
  });

  test('All mixes followed-venue and nearby rows, each with a reason chip', async ({ page }) => {
    await openDiscover(page);
    const rows = page.locator('.discover-row');
    await expect(rows.filter({ hasText: 'Bon Iver' })).toContainText('Venue you follow');
    // Mitski plays Irving Plaza: not followed, inside the New York region.
    await expect(rows.filter({ hasText: 'Mitski' })).toContainText('Near you');
    // The venue is on the row now that per-venue sections are gone. Below
    // 900px the whole row links to the artist page, so the venue link lives in the
    // row menu ("Go to venue", covered by discover-layout.spec.ts).
    const venueCell = rows.filter({ hasText: 'Bon Iver' }).locator('.discover-row__venue-cell');
    if ((page.viewportSize()?.width ?? 1440) >= 900) {
      await expect(venueCell.locator('a')).toHaveAttribute('href', /^\/venues\//);
    } else {
      await expect(venueCell).not.toBeEmpty();
    }
    await expect(page.locator('.discover-venue-group')).toHaveCount(0);
  });

  test('rows are sorted soonest first', async ({ page }) => {
    await openDiscover(page);
    const order = await page.locator('.discover-row__headliner').allInnerTexts();
    const idx = (name: string) => order.findIndex((t) => t.includes(name));
    // Seed offsets: Alvvays +7, Sam Morril +10, Meghan +14, Bon Iver +18.
    expect(idx('Alvvays')).toBeLessThan(idx('Sam Morril'));
    expect(idx('Sam Morril')).toBeLessThan(idx('Meghan Trainor'));
    expect(idx('Meghan Trainor')).toBeLessThan(idx('Bon Iver'));
  });

  test('filter chips narrow the feed and keep ?tab= in step', async ({ page }) => {
    await openDiscover(page);
    const reasons = page.locator('.discover-row [data-testid="discover-row-reason"]');

    await page.getByTestId('discover-filter-near-you').click();
    await expect(page).toHaveURL(/[?&]tab=near-you/);
    await expect(page.locator('.discover-row', { hasText: 'Mitski' })).toBeVisible();
    await expect(page.locator('.discover-row', { hasText: 'Bon Iver' })).toHaveCount(0);
    for (const text of await reasons.allInnerTexts()) expect(text).toContain('Near you');

    await page.getByTestId('discover-filter-venues').click();
    await expect(page).toHaveURL(/[?&]tab=venues/);
    await expect(page.locator('.discover-row', { hasText: 'Mitski' })).toHaveCount(0);
    for (const text of await reasons.allInnerTexts()) expect(text).toContain('Venue you follow');

    await page.getByTestId('discover-filter-new').click();
    const rowCount = await page.locator('.discover-row').count();
    expect(rowCount).toBeGreaterThan(0);
    await expect(page.locator('.discover-row [data-testid="discover-row-new"]')).toHaveCount(rowCount);

    await page.getByTestId('discover-filter-all').click();
    await expect(page).not.toHaveURL(/[?&]tab=/);
  });

  test('old ?tab= links land on the matching chip', async ({ page }) => {
    for (const [tab, chip] of [
      ['digest', 'new'],
      ['regions', 'near-you'],
      ['venues', 'venues'],
    ] as const) {
      await page.goto(`/discover?tab=${tab}`);
      await page.waitForLoadState('networkidle');
      await expect(page.getByTestId(`discover-filter-${chip}`)).toHaveAttribute('aria-pressed', 'true');
    }
  });

  test('search still filters the feed', async ({ page }) => {
    await openDiscover(page);
    await page.getByTestId('discover-search-input').fill('Mitski');
    await expect(page.locator('.discover-row')).toHaveCount(1);
    await page.getByTestId('discover-search-input').fill('zzzz-no-such-show');
    await expect(page.getByText(/No announcements match/)).toBeVisible();
  });

  test('Following panel lists venues, artists and regions with limits', async ({ page }) => {
    await openDiscover(page);
    const panel = await openFollowingPanel(page);
    const venues = panel.getByTestId('following-venues');
    await expect(venues).toContainText('Madison Square Garden');
    await expect(venues).toContainText(/4 \/ \d+ venues/);
    await expect(venues.getByRole('button', { name: /Follow another venue/i })).toBeVisible();
    await showSection(panel, 'Artists');
    await expect(panel.getByTestId('following-artists').getByRole('button', { name: /Follow another artist/i })).toBeVisible();
    await showSection(panel, 'Regions');
    const regions = panel.getByTestId('following-regions');
    await expect(regions).toContainText('New York');
    await expect(regions).toContainText('30 mi radius');

    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  });

  test('unfollowing a venue from the panel removes it and its rows', async ({ page }) => {
    await openDiscover(page);
    const panel = await openFollowingPanel(page);
    await panel.getByRole('button', { name: 'Unfollow Madison Square Garden' }).click();
    await expect(panel.getByTestId('following-venues')).not.toContainText('Madison Square Garden', { timeout: 5000 });
    // "Close Following" on the side / floating panel, the sheet's "Close" below 900.
    await page.getByRole('button', { name: /^Close( Following)?$/ }).click();
    await expect(page.locator('.discover-row', { hasText: 'Bon Iver' })).toContainText('Near you', { timeout: 10_000 });
  });

  test('regions in the panel can be unfollowed', async ({ page }) => {
    await openDiscover(page);
    const panel = await openFollowingPanel(page);
    await showSection(panel, 'Regions');
    const regions = panel.getByTestId('following-regions');
    await regions.getByRole('button', { name: 'Unfollow region Brooklyn' }).click();
    await expect(regions).not.toContainText('Brooklyn', { timeout: 5000 });
  });

  test('"Follow another artist" search in the panel calls discover.searchArtists', async ({ page }) => {
    await page.route('**/api/trpc/discover.searchArtists**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        // discover.searchArtists is unbatched (UNBATCHED_TRPC_PROCEDURES),
        // so the client expects a single response object, not a batch array.
        body: JSON.stringify({
          result: {
            data: {
              json: [
                { id: 'K8vZ917_1VV', name: 'Radiohead', imageUrl: null, mbid: null },
              ],
            },
          },
        }),
      });
    });

    await openDiscover(page);
    const panel = await openFollowingPanel(page);
    await showSection(panel, 'Artists');
    await panel.getByRole('button', { name: /Follow another artist/i }).click();
    const searchInput = panel.locator('input[placeholder*="Search artists"]');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('Radio');
    await expect(panel.getByText('Radiohead')).toBeVisible({ timeout: 5000 });
  });
});
