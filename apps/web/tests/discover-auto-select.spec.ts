import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';
import { discoverAction } from './helpers/discover';

// Following something from the Discover "Following" panel highlights the new
// entry in its list (count 0 until its first ingest lands), so the user can
// see what they just added without hunting for it.
async function openFollowingPanel(page: Page) {
  await page.goto('/discover');
  await page.waitForLoadState('networkidle');
  await (await discoverAction(page, /^Following/)).click();
  const panel = page.getByTestId('discover-following-panel');
  await expect(panel).toBeVisible();
  return panel;
}

test.describe('Discover Following panel: highlight on add', () => {
  test.beforeEach(async ({ page }: { page: Page }) => {
    await loginAndSeedAsWorker(page);
  });

  test('newly followed venue is highlighted in the panel', async ({ page }) => {
    const panel = await openFollowingPanel(page);
    await panel.getByRole('button', { name: /Follow another venue/i }).click();
    const input = page.locator('input[placeholder*="Search venues"]');
    await expect(input).toBeVisible({ timeout: 3000 });
    // Irving Plaza is seeded but not followed.
    await input.fill('Irving');

    const result = page
      .getByRole('dialog', { name: 'Follow a venue' })
      .getByRole('button', { name: /Irving Plaza/ })
      .first();
    await expect(result).toBeVisible({ timeout: 5000 });
    await result.click();

    const active = panel.locator('.discover-rail__item--active');
    await expect(active).toContainText('Irving Plaza', { timeout: 10_000 });
    await expect(active).toHaveCount(1);
    // The panel stays open behind the modal, so the user lands back in it.
    await expect(panel.getByTestId('following-venues')).toContainText(/5 \/ \d+ venues/);
  });

  test('newly followed artist is highlighted in the panel', async ({ page }) => {
    // searchArtists hits Ticketmaster — mock it; the follow itself runs
    // for real through performers.followAttraction.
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

    const panel = await openFollowingPanel(page);
    await panel.getByRole('button', { name: /^Artists/ }).click();
    await panel.getByRole('button', { name: /Follow another artist/i }).click();
    const searchInput = panel.locator('input[placeholder*="Search artists"]');
    await expect(searchInput).toBeVisible({ timeout: 3000 });
    await searchInput.fill('Radio');

    const result = panel.locator('button', { hasText: 'Radiohead' }).first();
    await expect(result).toBeVisible({ timeout: 5000 });
    await result.click();

    const active = panel.locator('.discover-rail__item--active');
    await expect(active).toContainText('Radiohead', { timeout: 10_000 });
    await expect(active).toHaveCount(1);
  });

  test('newly added region is highlighted in the panel', async ({ page }) => {
    const panel = await openFollowingPanel(page);
    await panel.getByRole('button', { name: /^Regions/ }).click();
    await panel.getByRole('button', { name: /Follow another region/i }).click();
    // Place search needs a Google key the test env doesn't have — use
    // the manual-coordinates path.
    await page.getByRole('button', { name: /Enter coordinates manually/i }).click();
    // In the dialog: Discover shows the same field to someone who follows nothing.
    await page.getByRole('dialog').locator('input[placeholder="e.g. Nashville"]').fill('Hoboken');
    await page.locator('input[placeholder="36.1627"]').fill('40.7440');
    await page.locator('input[placeholder="-86.7816"]').fill('-74.0324');
    await page.getByRole('button', { name: /^Follow Region$/ }).click();

    await expect(
      panel.locator('.discover-rail__item--active', { hasText: 'Hoboken' }),
    ).toBeVisible({ timeout: 10_000 });
  });
});
