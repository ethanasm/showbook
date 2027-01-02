import { mutate } from './helpers/fake-apple';
import { discoverAction, openFilters, searchDiscover } from './helpers/discover';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';
import { gotoSettled } from './helpers/streaming';

// The one-feed Discover page: one Filters button over a single list, a "New"
// marker per row, why a show is listed, and follow management in the Following panel.
//
// Seed (worker user): follows Madison Square Garden, Brooklyn Steel, The
// Beacon Theatre and Radio City; regions New York + Brooklyn; no artists.
// Irving Plaza / Comedy Cellar announcements are nearby-but-not-followed, so
// they reach the feed through the regions. The digest snapshot holds the
// first six followed-venue announcements by date.

async function openDiscover(page: Page, path = '/discover') {
  await gotoSettled(page, path);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.discover-row').first()).toBeVisible({ timeout: 15_000 });
}

async function openFollowingPanel(page: Page) {
  await (await discoverAction(page, /^Following/)).click();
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

  test('puts every filter behind one button, with no tabs, and says when the digest goes out', async ({ page }) => {
    await openDiscover(page);
    await expect(page.getByTestId('discover-filters')).toHaveText('Filters');
    const panel = await openFilters(page);
    await expect(panel.getByRole('checkbox', { name: /^New/ })).not.toBeChecked();
    for (const name of [/^Venue/, /^Artist/, /^Region/]) {
      await expect(panel.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'false');
    }
    await expect(page.getByText(/daily email · every morning/).first()).toBeAttached();
    await expect(page.getByText(/weekly Monday digest/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Followed venues/i })).toHaveCount(0);
  });

  test('All mixes followed-venue and nearby rows', async ({ page }) => {
    await openDiscover(page);
    const rows = page.locator('.discover-row');
    await expect(rows.filter({ hasText: 'Bon Iver' })).toBeVisible();
    // Mitski plays Irving Plaza: not followed, inside the New York region.
    await expect(rows.filter({ hasText: 'Mitski' })).toBeVisible();
    // The venue is on the row now that per-venue sections are gone. Below
    // 900px the whole row opens its details, which have the venue link ("Go to
    // venue", covered by discover-layout.spec.ts).
    const venueCell = rows.filter({ hasText: 'Bon Iver' }).locator('.discover-row__venue');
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

  test('the Region menu narrows the feed, followed venues included', async ({ page }) => {
    await openDiscover(page);
    await openFilters(page, 'regions');
    await page.getByTestId('discover-option-regions-any').click();
    await expect(page).toHaveURL(/[?&]region=any/);
    await expect(page.locator('.discover-row', { hasText: 'Mitski' })).toBeVisible();
    // Madison Square Garden is followed and in the region: it counts for both.
    await expect(page.locator('.discover-row', { hasText: 'Bon Iver' })).toBeVisible();
  });

  test('the Venue menu picks one venue, then several, and keeps the URL in step', async ({ page }) => {
    await openDiscover(page);
    const button = page.getByTestId('discover-filters');
    const chosen = page.getByTestId('discover-filter-venues');
    const menu = await openFilters(page, 'venues');
    await expect(menu).toBeVisible();

    // Every followed venue is listed; the search narrows the menu only.
    await expect(menu.getByRole('checkbox')).toHaveCount(5);
    await menu.getByPlaceholder('Find a venue you follow').fill('madison');
    await expect(menu.getByRole('checkbox')).toHaveCount(1);
    const msg = menu.getByRole('checkbox', { name: /Madison Square Garden/ });
    await msg.check();
    await expect(chosen).toContainText('Madison Square Garden');
    await expect(page).toHaveURL(/[?&]venue=[0-9a-f-]{36}$/);

    await menu.getByPlaceholder('Find a venue you follow').fill('');
    await menu.getByRole('checkbox', { name: /Beacon Theatre/ }).check();
    await expect(chosen).toContainText('2 venues');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    const venues = await page.locator('.discover-row__venue').allInnerTexts();
    expect(venues.length).toBeGreaterThan(0);
    for (const venue of venues) expect(venue).toMatch(/Madison Square Garden|Beacon Theatre/);
    await expect(page.getByTestId('discover-summary')).toContainText(
      new RegExp(`^${venues.length} shows? at `),
    );

    // The link reopens the same list.
    await gotoSettled(page, page.url());
    await expect(button).toHaveText('Filters1');
    await expect(page.locator('.discover-row')).toHaveCount(venues.length);

    await openFilters(page);
    await expect(chosen).toContainText('2 venues');
    await page.getByTestId('discover-filter-venues-clear').click();
    await expect(chosen).toContainText('All');
    await expect(button).toHaveText('Filters');
    await expect(page).not.toHaveURL(/[?&]venue=/);
    await expect(page.getByTestId('discover-summary')).toHaveCount(0);
  });

  test('New combines with a list, and Clear all clears everything', async ({ page }) => {
    await openDiscover(page);
    await openFilters(page);
    await page.getByTestId('discover-filter-new').click();
    await expect(page).toHaveURL(/[?&]tab=new/);
    const rows = page.locator('.discover-row');
    const rowCount = await rows.count();
    expect(rowCount).toBeGreaterThan(0);
    await expect(rows.getByTestId('discover-row-new')).toHaveCount(rowCount);

    await openFilters(page, 'venues');
    await page.getByTestId('discover-option-venues-any').click();
    await expect(page.getByTestId('discover-filters')).toHaveText('Filters2');
    await expect(page.getByTestId('discover-summary')).toContainText('at venues you follow');

    await page.getByTestId('discover-filter-all').click();
    await expect(page.getByTestId('discover-filters')).toHaveText('Filters');
    await expect(page.getByTestId('discover-filter-new').getByRole('checkbox')).not.toBeChecked();
    await expect(page).not.toHaveURL(/[?&](tab|venue)=/);
  });

  test('old ?tab= links land on the matching filter', async ({ page }) => {
    for (const [tab, summary] of [
      ['digest', /^\d+ new show/],
      ['regions', /near you|regions you follow/],
      ['venues', /at venues you follow/],
    ] as const) {
      await openDiscover(page, `/discover?tab=${tab}`);
      await expect(page.getByTestId('discover-filters')).toHaveText('Filters1');
      await expect(page.getByTestId('discover-summary')).toContainText(summary);
    }
  });

  test('search still filters the feed', async ({ page }) => {
    await openDiscover(page);
    await searchDiscover(page, 'Mitski');
    await expect(page.locator('.discover-row')).toHaveCount(1);
    await searchDiscover(page, 'zzzz-no-such-show');
    await expect(page.getByRole('button', { name: 'Search all of Showbook' })).toBeVisible();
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
    // Still in the region, so it stays, but not as a show at a followed venue.
    await expect(page.locator('.discover-row', { hasText: 'Bon Iver' })).toBeVisible();
    await openFilters(page, 'venues');
    await page.getByTestId('discover-option-venues-any').click();
    await expect(page.locator('.discover-row', { hasText: 'Bon Iver' })).toHaveCount(0, { timeout: 10_000 });
  });

  test('regions in the panel can be unfollowed', async ({ page }) => {
    await openDiscover(page);
    const panel = await openFollowingPanel(page);
    await showSection(panel, 'Regions');
    const regions = panel.getByTestId('following-regions');
    await regions.getByRole('button', { name: 'Unfollow region Brooklyn' }).click();
    await expect(regions).not.toContainText('Brooklyn', { timeout: 5000 });
  });

  test('a link opens the panel on its list, and closing it sticks', async ({ page }) => {
    await page.goto('/discover?following=regions');
    const panel = page.getByTestId('discover-following-panel');
    await expect(panel.getByTestId('following-regions')).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/discover$/);
    await page.getByRole('button', { name: /^Close( Following)?$/ }).click();
    await expect(panel).toHaveCount(0);
  });

  test('a region paused in the past can be resumed or unfollowed', async ({ page }) => {
    const prefs = await page.request.get('/api/trpc/preferences.get');
    const regions = (await prefs.json()).result.data.json.regions as { id: string; cityName: string }[];
    const brooklyn = regions.find((r) => r.cityName.startsWith('Brooklyn'))!;
    await mutate(page, 'preferences.toggleRegion', { regionId: brooklyn.id });

    await page.goto('/discover?following=regions');
    const list = page.getByTestId('following-regions');
    const row = list.getByRole('listitem').filter({ hasText: 'Brooklyn' });
    await expect(row).toContainText('Paused');
    await expect(row.getByRole('button', { name: /^Unfollow region/ })).toBeVisible();
    await row.getByRole('button', { name: /^Resume/ }).click();
    await expect(row).toContainText('upcoming');
    await expect(row.getByRole('button', { name: /^Resume/ })).toHaveCount(0);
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
