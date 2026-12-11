import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';

async function loginSeeded(page: Page) {
  await loginAndSeedAsWorker(page);
}

// The bottom bar shows under 900px: Home, Shows, Add, Map, Discover.
// Preferences (the old "Me" tab), Venues and Artists live in the header
// avatar menu.
test.describe('Bottom nav — mobile viewport', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await loginSeeded(page);
  });

  const bar = (page: Page) => page.getByTestId('bottom-bar');

  test('center + button navigates to /add directly', async ({ page }) => {
    const addLink = bar(page).getByRole('link', { name: /^Add a show$/i });
    await expect(addLink).toBeVisible({ timeout: 8000 });

    await addLink.click();
    await page.waitForURL('**/add', { timeout: 8000 });
  });

  test('Discover tab navigates to /discover', async ({ page }) => {
    const discoverLink = bar(page).getByRole('link', { name: /^Discover$/i });
    await expect(discoverLink).toBeVisible({ timeout: 8000 });
    await discoverLink.click();
    await page.waitForURL('**/discover', { timeout: 8000 });
  });

  test('Shows tab navigates to /shows', async ({ page }) => {
    const showsLink = bar(page).getByRole('link', { name: /^Shows$/i });
    await expect(showsLink).toBeVisible({ timeout: 8000 });
    await showsLink.click();
    await page.waitForURL('**/shows**', { timeout: 8000 });
  });

  test('Map tab navigates to /map', async ({ page }) => {
    const mapLink = bar(page).getByRole('link', { name: /^Map$/i });
    await expect(mapLink).toBeVisible({ timeout: 8000 });
    await mapLink.click();
    await page.waitForURL('**/map', { timeout: 8000 });
  });

  test('there is no Me tab; Preferences is in the avatar menu and opens /preferences', async ({ page }) => {
    await expect(bar(page).getByRole('link', { name: /^Me$/i })).toHaveCount(0);
    await page.getByRole('button', { name: /account menu/i }).click();
    await page.getByRole('menuitem', { name: 'Preferences' }).click();
    await page.waitForURL('**/preferences', { timeout: 8000 });
    expect(page.url()).not.toContain('/me');
  });
});
