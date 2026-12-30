import { test, expect } from '@playwright/test';
import { seedSession } from './signin-states-helpers';
import { stubTrpc } from './helpers/session';

// Signing out part-way through the offline download has to end it. It used
// to go on without a token, one refused request per show, venue and artist.
// Deleting the account is the sign-out here: the Sign out row asks through
// Alert.alert, which does nothing on the web build.

test('signing out during the offline download ends it', async ({ page }) => {
  const shows = Array.from({ length: 60 }, (_, i) => ({
    id: `show-${i}`,
    state: 'past',
    kind: 'concert',
    date: '2026-01-01',
    venue: { id: `venue-${i}`, name: `Venue ${i}`, city: 'Oakland' },
    showPerformers: [],
  }));
  await seedSession(page, { firstRunComplete: true });
  await stubTrpc(page, { 'shows.list': shows, 'account.delete': { deleted: true } });

  let downloads = 0;
  let signedIn = true;
  let afterSignOut = 0;
  // Registered last, so it runs first: hold each reply long enough that the
  // download is still going when the account is deleted.
  await page.route('**/api/trpc/**', async (route) => {
    const url = route.request().url();
    if (/shows\.detail|media\.listFor|venues\.detail/.test(url)) {
      downloads += 1;
      if (!signedIn) afterSignOut += 1;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    await route.fallback();
  });

  await page.goto('/me');
  await expect.poll(() => downloads).toBeGreaterThan(0);
  await page.getByTestId('me-delete').click();
  await page.getByTestId('delete-choose-account').click();
  await page.getByTestId('delete-input').fill('DELETE');
  await page.getByTestId('delete-confirm').click();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();

  signedIn = false;
  await page.waitForTimeout(1500);
  expect(afterSignOut).toBe(0);
});
