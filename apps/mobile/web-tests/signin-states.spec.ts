import { test, expect, type Page } from '@playwright/test';
import { WIDTHS, goOffline, horizontalOverflow, seedSession, stubTrpc } from './signin-states-helpers';

// Task 4.9 (Datebook sign-in, first run and system states). At each mobile
// width class: every control on the screen is reachable, nothing scrolls
// sideways, and on medium and tablet the screen sits in a centred column no
// wider than 480pt (phone stays full width).

const COLUMN_CAP = 480;

async function expectColumn(page: Page, testId: string, viewportWidth: number): Promise<void> {
  // A stack keeps earlier screens mounted but hidden; measure the visible one.
  const box = await page.getByTestId(testId).filter({ visible: true }).first().boundingBox();
  expect(box, `${testId} not found`).not.toBeNull();
  if (!box) return;
  if (viewportWidth < 600) {
    expect(box.width).toBeGreaterThan(viewportWidth - 40);
  } else {
    expect(box.width).toBeLessThanOrEqual(COLUMN_CAP + 1);
    // Centred: equal margins either side, within a couple of points.
    const left = box.x;
    const right = viewportWidth - (box.x + box.width);
    expect(Math.abs(left - right)).toBeLessThanOrEqual(2);
  }
  expect(await horizontalOverflow(page)).toBeNull();
}

test('sign-in on a short phone with Reduce Motion: every picture loaded, buttons on screen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 375, height: 667 });
  await stubTrpc(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeInViewport({ timeout: 15_000 });
  await expect(page.getByText(/What you saw, what they played/)).toHaveCount(0);
  const pictures = page.getByTestId('signin-art').locator('img');
  await expect(pictures).toHaveCount(7);
  await expect
    .poll(() => pictures.evaluateAll((els) => els.filter((el) => (el as HTMLImageElement).naturalWidth > 0).length))
    .toBe(7);
  const boxes = await pictures.evaluateAll((els) => els.map((el) => JSON.stringify(el.getBoundingClientRect())));
  await page.waitForTimeout(400);
  expect(await pictures.evaluateAll((els) => els.map((el) => JSON.stringify(el.getBoundingClientRect())))).toEqual(boxes);
});

for (const w of WIDTHS) {
  test.describe(`sign-in and first run at ${w.name} (${w.width}x${w.height})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: w.width, height: w.height });
    });

    test('sign-in: button, error alert, column', async ({ page }) => {
      await stubTrpc(page);
      await page.goto('/');
      const button = page.getByRole('button', { name: 'Sign in with Google' });
      await expect(button).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('heading', { name: 'Your life in shows.' })).toBeVisible();
      await expect(page.getByText(/What you saw, what they played/)).toBeVisible();
      await expect(page.getByTestId('signin-art').locator('img')).toHaveCount(7);
      await expect(page.getByRole('link', { name: 'Need help?' })).toBeInViewport();
      await expectColumn(page, 'content-column', w.width);
      // The web bundle runs the E2E bypass with no baked session, so a tap
      // surfaces the sign-in error.
      await button.click();
      await expect(page.getByRole('alert').filter({ hasText: /expected/i })).toBeVisible();
      await expect(button).toBeVisible();
    });

    test('welcome: agenda and Set up showbook', async ({ page }) => {
      await seedSession(page, { firstRunComplete: false });
      await stubTrpc(page);
      await page.goto('/');
      await expect(page.getByText('Welcome, Ethan.')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('Signed in')).toBeVisible();
      for (const label of ['Region, for nearby shows and email', 'Gmail, optional']) {
        await expect(page.getByText(label)).toBeVisible();
      }
      await expectColumn(page, 'content-column', w.width);
      await page.getByRole('button', { name: 'Set up showbook' }).click();
      await expect(page.getByText('Step 1 of 3')).toBeVisible();
    });

    test('location step: Skip, primary, secondary', async ({ page }) => {
      await seedSession(page, { firstRunComplete: false });
      await stubTrpc(page);
      await page.goto('/first-run/location');
      await expect(page.getByText('Shows near you.')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('Step 1 of 3')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Share my region' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Use city instead' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
      await expectColumn(page, 'content-column', w.width);
    });

    test('location step: only the rounded position leaves the screen', async ({ page }) => {
      await seedSession(page, { firstRunComplete: false });
      await stubTrpc(page);
      await page.goto('/first-run/location');
      // The web location shim reports 40.7128, -74.006.
      await page.getByRole('button', { name: 'Share my region' }).click({ timeout: 15_000 });
      await expect(page).toHaveURL(/\/first-run\/region\?lat=40\.71&lng=-74\.01$/);
    });

    test('region step: city search, results, radius, lookup error', async ({ page }) => {
      await seedSession(page, { firstRunComplete: false });
      await stubTrpc(page, {
        stubs: {
          'enrichment.searchPlaces': [
            { placeId: 'p-sf', displayName: 'San Francisco', formattedAddress: 'San Francisco, CA, USA' },
          ],
        },
      });
      // Coordinates the web location shim can't name, so the lookup fails.
      await page.goto('/first-run/region?lat=37.77&lng=-122.42');
      await expect(page.getByText('Your home base.')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('alert').filter({ hasText: /pick a city/i })).toBeVisible();
      for (const mi of [15, 25, 50, 100]) {
        await expect(page.getByRole('radio', { name: `${mi} mi` })).toBeVisible();
      }
      await page.getByRole('radio', { name: '50 mi' }).click();
      await expect(page.getByRole('button', { name: 'Choose your city' })).toBeDisabled();
      await page.getByTestId('region-city-input').fill('San');
      await expect(page.getByRole('button', { name: /San Francisco, CA/ })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Use San Francisco' })).toBeEnabled();
      await expect(page.getByRole('button', { name: 'Skip for now' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Skip', exact: true })).toBeVisible();
      await expectColumn(page, 'content-column', w.width);
    });

    test('gmail step: Not now, and Import opens the Gmail import', async ({ page }) => {
      await seedSession(page, { firstRunComplete: false });
      await stubTrpc(page);
      await page.goto('/first-run/gmail');
      await expect(page.getByText('Pull in past tickets.')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('Step 3 of 3 · Optional')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Not now' })).toBeVisible();
      await expect(page.getByText('Ticketmaster').first()).toBeVisible();
      await expectColumn(page, 'content-column', w.width);
      await page.getByRole('button', { name: 'Import from Gmail' }).click();
      await expect(page.getByTestId('gmail-warning')).toBeVisible();
      await expect(page.getByTestId('gmail-connect-primary')).toBeVisible();
    });
  });

  test.describe(`system states at ${w.name} (${w.width}x${w.height})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: w.width, height: w.height });
    });

    test('over quota: usage, Manage storage, Not now, Back', async ({ page }) => {
      const GB = 1024 ** 3;
      await seedSession(page, { firstRunComplete: true });
      await stubTrpc(page, {
        stubs: {
          'media.getQuota': {
            used: { userBytes: 4.9 * GB, globalBytes: 0, showBytes: 0 },
            limits: { userBytes: 5 * GB, globalBytes: 100 * GB, showBytes: GB },
          },
        },
      });
      await page.goto('/over-quota');
      await expect(page.getByText('4.9 GB of 5.0 GB used')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Manage storage' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Go back' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
      await expectColumn(page, 'content-column', w.width);
    });

    test('over quota: quota unavailable', async ({ page }) => {
      await seedSession(page, { firstRunComplete: true });
      await stubTrpc(page, { errors: ['media.getQuota'] });
      await page.goto('/over-quota');
      await expect(page.getByText('Quota unavailable')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Manage storage' })).toBeVisible();
    });

    test('error fallback: message and Try again', async ({ page }) => {
      await seedSession(page, { firstRunComplete: true });
      await stubTrpc(page, {
        stubs: { 'shows.detail': { id: 'broken-show', showPerformers: 'not-a-list' } },
      });
      await page.goto('/show/broken-show');
      await expect(page.getByText('Something went wrong')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expectColumn(page, 'content-column', w.width);
    });

    test('cold-launch offline screen', async ({ page }) => {
      await stubTrpc(page);
      await page.goto('/_offline');
      await expect(page.getByText('You’re offline')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(/needs a connection/)).toBeVisible();
      await expectColumn(page, 'content-column', w.width);
    });

    test('offline banner over the tab shell', async ({ page }) => {
      await seedSession(page, { firstRunComplete: true });
      await stubTrpc(page);
      await page.goto('/');
      await expect(page.getByRole('tablist').first()).toBeVisible({ timeout: 15_000 });
      await goOffline(page);
      await expect(page.getByRole('alert', { name: 'Offline mode' })).toBeVisible({ timeout: 10_000 });
      expect(await horizontalOverflow(page)).toBeNull();
    });
  });
}
