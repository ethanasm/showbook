import { test, expect, type Page } from '@playwright/test';
import { loginAsWorker, seedForWorker } from './helpers/auth';
import { gotoSettings } from './helpers/settings';

// Verifies the post-review fixes:
//   - Fix #1: Theme hydrates from server prefs on a fresh browser context
//   - Fix #2: Digest time picker only allows whole hours and saves HH:00
//   - Fix #5: the region form has a manual coords fallback + error surface
//   - Fix #7: the venue search surfaces Places search errors
//   - Fix #8: Profile card shows name + sign-out; avatar menu shows real user
//   - compactMode actually changes list-page row density

async function login(page: Page, email?: string) {
  await loginAsWorker(page, email ? { email } : {});
}

/** Regions and venues are followed from Discover's Following panel. */
async function openFollowing(page: Page, section: 'regions' | 'venues', add: string) {
  await page.goto(`/discover?following=${section}`);
  await page
    .getByTestId('discover-following-panel')
    .getByRole('button', { name: add })
    .click();
}

/** The form in the dialog: Discover shows the same city field to someone who follows nothing yet. */
function regionDialog(page: Page) {
  return page.getByRole('dialog');
}

test.describe('Settings fixes', () => {
  test.describe.configure({ mode: 'serial' });

  test('the profile card shows name and sign-out button', async ({ page }, testInfo) => {
    await login(page);
    await gotoSettings(page);
    const main = page.getByRole('main');
    const expectedEmail = `e2e-w${testInfo.parallelIndex}@showbook.dev`;
    const expectedName = `Worker ${testInfo.parallelIndex}`;
    await expect(main.getByText(expectedEmail)).toBeVisible();
    await expect(main.getByText(expectedName)).toBeVisible();
    await expect(main.getByRole('button', { name: /Sign out/i })).toBeVisible();
  });

  test('avatar menu shows the session user, not a placeholder', async ({ page }, testInfo) => {
    await login(page);
    await gotoSettings(page);
    await page.getByRole('button', { name: /account menu/i }).click();
    const menuContent = await page.getByRole('menu').innerText();
    expect(menuContent).toContain(`Worker ${testInfo.parallelIndex}`);
    expect(menuContent).not.toContain('Ethan Smith');
  });

  // The configurable digest time was removed when the daily digest was
  // consolidated to fire at 08:00 ET (commit 058b410). The picker is
  // gone; nothing to assert here.

  test('the region form has a coordinates fallback', async ({ page }) => {
    await login(page);
    await openFollowing(page, 'regions', 'Follow another region');
    const manualToggle = page.getByRole('button', { name: /Enter coordinates manually/i });
    await expect(manualToggle).toBeVisible();
    await manualToggle.click();
    const lat = page.locator('input[placeholder="36.1627"]');
    const lng = page.locator('input[placeholder="-86.7816"]');
    await expect(lat).toBeVisible();
    await expect(lng).toBeVisible();
    await regionDialog(page).locator('input[placeholder*="Nashville"]').fill('Nashville');
    await lat.fill('36.1627');
    await lng.fill('-86.7816');
    const addBtn = page.getByRole('button', { name: 'Follow Region', exact: true });
    await addBtn.click();
    await expect(page.getByText('Nashville', { exact: false }).first()).toBeVisible({ timeout: 5000 });
  });

  test('the region form surfaces search errors', async ({ page }) => {
    await login(page);
    await openFollowing(page, 'regions', 'Follow another region');
    await regionDialog(page).locator('input[placeholder*="Nashville"]').fill('Boston');
    // The dropdown must reach a terminal state — never hang on "Searching…".
    // Poll until we observe one of the terminal outcomes.
    await expect.poll(async () => {
      const bodyText = await page.locator('body').innerText();
      const hasError = bodyText.includes('Search unavailable') || bodyText.includes('unavailable right now');
      const hasNoMatches = bodyText.includes('No matches');
      const hasResults = await page.locator('button').filter({ hasText: /Boston/ }).count();
      return hasError || hasNoMatches || hasResults > 0;
    }, { timeout: 5000 }).toBeTruthy();
  });

  test('the venue search reaches a terminal state', async ({ page }) => {
    await login(page);
    await openFollowing(page, 'venues', 'Follow another venue');
    await page.locator('input[placeholder*="Search venues"]').fill('Madison Square Garden');
    // Poll until the dropdown reaches a terminal state — error banner, real
    // results, or "No venues found". Never a permanent "Searching…" spinner.
    await expect.poll(async () => {
      const bodyText = await page.locator('body').innerText();
      const hasError = bodyText.includes('Google Places search is unavailable');
      const hasNoVenuesMsg = bodyText.includes('No venues found');
      const hasResults = await page.locator('button').filter({ hasText: /Madison Square Garden/i }).count();
      const stillSearching = bodyText.includes('Searching…') || bodyText.includes('Searching...');
      return !stillSearching && (hasError || hasNoVenuesMsg || hasResults > 0);
    }, { timeout: 6000 }).toBeTruthy();
  });

  test('compactMode reduces row padding on shows page', async ({ page }) => {
    await login(page);
    await seedForWorker(page);

    // Force compactMode to a known starting value (off).
    await gotoSettings(page);
    const toggle = page.getByRole('switch', { name: 'Compact lists' });
    if ((await toggle.getAttribute('aria-checked')) === 'true') {
      await toggle.click();
      await page.waitForTimeout(600);
    }

    await page.goto('/shows?view=past');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.show-row').first()).toBeVisible({ timeout: 10_000 });
    const looseHeight = (await page.locator('.show-row').first().boundingBox())!.height;

    // Turn compact mode ON.
    await gotoSettings(page);
    const toggle2 = page.getByRole('switch', { name: 'Compact lists' });
    await toggle2.click();
    await page.waitForTimeout(800);

    await page.goto('/shows?view=past');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.show-row').first()).toBeVisible({ timeout: 10_000 });
    const compactHeight = (await page.locator('.show-row').first().boundingBox())!.height;
    const compactAttr = await page.locator('html').getAttribute('data-compact');

    expect(compactAttr).toBe('true');
    expect(compactHeight).toBeLessThan(looseHeight);

    await page.screenshot({
      path: 'test-results/screenshots/shows-compact.png',
      fullPage: true,
    });

    // Reset to off so other tests start clean.
    await gotoSettings(page);
    const toggle3 = page.getByRole('switch', { name: 'Compact lists' });
    if ((await toggle3.getAttribute('aria-checked')) === 'true') {
      await toggle3.click();
      await page.waitForTimeout(500);
    }
  });

  test('theme hydrates from server in a fresh context', async ({ browser }) => {
    // Set theme to "light" in context A.
    const ctxA = await browser.newContext({ ignoreHTTPSErrors: true });
    const a = await ctxA.newPage();
    await login(a);
    await gotoSettings(a);
    const lightBtn = a.getByRole('button', { name: 'Light', exact: true });
    await lightBtn.click();
    // Wait for the prefs mutation to round-trip (button reflects active state).
    await expect(lightBtn).toHaveAttribute('aria-pressed', 'true').catch(async () => {
      // Fallback: data-theme on <html> updates after the mutation lands.
      await expect(a.locator('html')).toHaveAttribute('data-theme', 'light', { timeout: 3000 });
    });
    await ctxA.close();

    // Open a brand new context (clears localStorage) and log in as same user.
    const ctxB = await browser.newContext({ ignoreHTTPSErrors: true });
    const b = await ctxB.newPage();
    await login(b);
    // Theme hydrates from server prefs after first paint — wait for it.
    await expect(b.locator('html')).toHaveAttribute('data-theme', 'light', { timeout: 5000 });
    await ctxB.close();
  });
});

test('the data download needs a signed-in user', async ({ page, playwright, baseURL }) => {
  await login(page);
  const mine = await page.request.get('/api/account/export');
  expect(mine.ok()).toBe(true);
  expect((await mine.json()).user.email).toContain('@showbook.dev');

  const anonymous = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors: true });
  expect((await anonymous.get('/api/account/export')).status()).toBe(401);
  const headers = { Authorization: 'Bearer nope' };
  expect((await anonymous.get('/api/account/export', { headers })).status()).toBe(401);
  await anonymous.dispose();
});
