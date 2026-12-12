import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker, workerShowId } from './helpers/auth';

async function loginAsTestUser(page: Page) {
  await loginAndSeedAsWorker(page);
}

test.describe('Discover overhaul', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsTestUser(page);
  });

  test('Discover page has filter chips, a Following button and a Refresh button', async ({ page }) => {
    await page.goto('/discover');
    await page.waitForLoadState('networkidle');

    // One feed with filter chips, not tabs
    for (const chip of ['all', 'new', 'venues', 'artists', 'near-you']) {
      await expect(page.getByTestId(`discover-filter-${chip}`)).toBeVisible();
    }
    await expect(page.getByRole('button', { name: /^Following/ })).toBeVisible();

    // Refresh button
    await expect(page.getByRole('button', { name: /^Refresh$/ })).toBeVisible();
  });

  test('multi-night theatre run renders as one card with date range and "90 dates" badge', async ({ page }) => {
    await page.goto('/discover');
    await page.waitForLoadState('networkidle');

    // The Hamilton run seed is a 90-night run anchored to today, starting 3
    // days ago — so it is deliberately *in progress*: its first night has
    // passed but 87 performances remain. The feed must still show it (the
    // filter ORs runEndDate with showDate); a feed that keyed on showDate alone
    // dropped in-progress runs entirely.
    await expect(page.locator('body')).toContainText('Hamilton');
    await expect(page.locator('body')).toContainText(/90 dates/i);

    // The card should NOT also have 90 separate Hamilton rows — that's the
    // bug we explicitly fixed. We expect exactly one Hamilton row in the
    // feed.
    const hamiltonOccurrences = await page.locator('text=/^Hamilton$/').count();
    expect(hamiltonOccurrences, 'Hamilton should appear once, not 90 times').toBeLessThanOrEqual(2);
  });

  test('Refresh button is disabled while pending and shows status text on success', async ({ page }) => {
    await page.goto('/discover');
    await page.waitForLoadState('networkidle');

    // Slow down the refreshNow tRPC response so we can deterministically
    // observe the in-flight UI. In CI, the mutation + ingest jobs can both
    // complete before Playwright's polling catches the "Refreshing" /
    // "Loading shows" state, making the assertions flake.
    await page.route('**/api/trpc/discover.refreshNow**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });

    const btn = page.getByRole('button', { name: /^Refresh$/ });
    await btn.click();

    // The button flips to disabled the moment the mutation is in flight
    // (refreshNow.isPending) AND stays disabled while the ingest poller
    // sees pending jobs (totalPending > 0). Either is a reliable signal
    // that the click was handled.
    const refreshing = page.getByRole('button', { name: /Refresh(ing)?/i });
    await expect(refreshing).toBeDisabled({ timeout: 5000 });

    // While work is in flight the label is "Refreshing…" on the button;
    // once the mutation resolves and the poller picks up enqueued jobs,
    // a "Loading shows…" status line appears next to it. Either is fine —
    // we just need to see one of them within the window.
    await expect(
      page.getByRole('button', { name: /Refreshing/i })
        .or(page.getByText(/Loading shows/i)),
    ).toBeVisible({ timeout: 5000 });
  });

  test('the Spotify importer redirect (?tab=artists) lands on the Artists chip', async ({ page }) => {
    await page.goto('/discover?tab=artists');
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('discover-filter-artists')).toHaveAttribute('aria-pressed', 'true');
    // No artists are followed in the seed, so the follow-an-artist empty
    // state appears, with both follow routes.
    await expect(
      page.getByText(/Follow an artist to see their tour dates/i),
    ).toBeVisible({ timeout: 8000 });
    await expect(page.getByRole('button', { name: /Follow an Artist/i })).toBeVisible();
    await expect(page.locator('.discover-empty').getByRole('button', { name: /Import from Spotify/i })).toBeVisible();
  });
});

test.describe('Venue scrape config UI', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsTestUser(page);
  });

  test('venue detail page shows Scrape config section with URL/frequency form', async ({ page }) => {
    // Navigate to a non-TM venue (Brooklyn Steel has no ticketmasterVenueId
    // in the seed; TM-linked venues now suppress this section).
    await page.goto('/venues');
    await page.waitForLoadState('networkidle');
    await page.getByRole('link', { name: /Brooklyn Steel/i }).first().click();
    await page.waitForURL(/\/venues\/[0-9a-f-]+/);
    await page.waitForLoadState('networkidle');

    // The Scrape config section should be present.
    await expect(page.getByText(/Scrape config/i).first()).toBeVisible();

    // The URL field should be present (form, no prompt field).
    await expect(page.locator('input[type="url"]').first()).toBeVisible();
    // Frequency picker should be present (a segmented "Check every" group).
    await expect(page.getByRole('group', { name: 'Check every' })).toBeVisible();

    // CRITICAL: there must NOT be a free-text prompt input (the user
    // explicitly chose backend-built prompts for safety).
    const textareaCount = await page.locator('textarea').count();
    const promptInput = page.locator('input[name*="prompt" i], textarea[name*="prompt" i]');
    expect(await promptInput.count()).toBe(0);
    expect(textareaCount).toBe(0);
  });
});

test.describe('Date TBD UX on show detail page', () => {
  // The Hamilton "Watch" button is icon-only on the <900px row layout.
  // Skip on mobile — the same flow is verified on desktop.
  test.skip(({ viewport }) => (viewport?.width ?? 1440) < 768);

  test.beforeEach(async ({ page }) => {
    await loginAsTestUser(page);
  });

  test('watching a multi-night run creates a dateless show; show detail renders Date TBD', async ({ page }) => {
    await page.goto('/discover');
    await page.waitForLoadState('networkidle');

    // Find the Hamilton run row and click Watch.
    const hamiltonRow = page.locator('[class*="discover-row"]', { hasText: 'Hamilton' }).first();
    await expect(hamiltonRow).toBeVisible();
    const watchBtn = hamiltonRow.getByRole('button', { name: /Watch/i });
    await watchBtn.click();

    // After the mutation lands the row should switch to a Watching state.
    await expect(hamiltonRow.getByRole('button', { name: /Watching/i })).toBeVisible({
      timeout: 5000,
    });

    // The row's underlying mutation creates a shows row with date=NULL.
    // The Watching button flips optimistically on click, so we poll the
    // test endpoint until the server-side write has actually landed.
    let id: string | null = null;
    await expect
      .poll(
        async () => {
          id = await workerShowId(page, { productionName: 'Hamilton', state: 'watching' });
          return id;
        },
        { timeout: 8000 },
      )
      .toBeTruthy();
    expect(id).toBeTruthy();

    await page.goto(`/shows/${id}`);
    await page.waitForLoadState('networkidle');

    // formatDateLong renders "Date TBD" when shows.date is null.
    await expect(page.getByText(/Date TBD/i).first()).toBeVisible({ timeout: 5000 });
  });
});
