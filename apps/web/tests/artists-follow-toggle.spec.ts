import { test, expect } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';
import { gotoSettled } from './helpers/streaming';

// Smoke check for the inline follow toggle on /artists. The toggle
// lives inside the row's <Link> wrapper, so clicking it must
// stopPropagation/preventDefault — otherwise it would navigate to the
// artist detail page instead of toggling follow state.

test.describe('/artists — inline follow toggle', () => {
  test('clicking the Follow pill flips follow state without navigating', async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await page.goto('/artists');

    // Pick the first follow toggle on the page. The data-testid carries
    // the artist id; we don't need it — we just need a stable selector.
    const toggle = page.locator('[data-testid^="artist-follow-toggle-"]').first();
    await expect(toggle).toBeVisible();

    // The visible label is the state: "Follow" or "Following". The
    // accessible name adds the artist ("Follow Radiohead").
    const startingLabel = (await toggle.textContent())?.startsWith('Following')
      ? 'Following'
      : 'Follow';
    const flippedLabel = startingLabel === 'Following' ? 'Follow' : 'Following';

    await toggle.click();

    // URL stays on /artists (no navigation to /artists/<id>).
    await expect(page).toHaveURL(/\/artists(?:\?.*)?$/);

    // The label flips. The tRPC mutation is async; wait for the
    // re-render to land.
    await expect(toggle).toHaveText(new RegExp(`^${flippedLabel}\\b`));

    // Restore the original state so this test doesn't leak follow rows
    // into the shared worker user — other specs (e.g.
    // artists-followed-only.spec.ts) assume the seeded user has zero
    // follows. The `/api/test/seed` endpoint does not reset follow
    // rows, so the cleanup has to happen client-side.
    await toggle.click();
    await expect(toggle).toHaveText(new RegExp(`^${startingLabel}\\b`));
  });
});

test('/artists leaves out which data sources an artist is linked to', async ({ page }) => {
  // That is upkeep detail. It stays on the artist's own page.
  await loginAndSeedAsWorker(page);
  await gotoSettled(page, '/artists');

  const list = page.getByTestId('artists-list');
  await expect(list.getByTestId('artist-row').first()).toBeVisible();
  await expect(list).not.toContainText(/Ticketmaster|MusicBrainz|Not linked/);
});
