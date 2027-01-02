/**
 * Datebook Task 2.4: every control on the show page and the song page is
 * reachable at 390, 820, 1024 and 1366 wide (one width per class), and
 * nothing scrolls sideways.
 * What there is to do with a show sits behind "Show options".
 */
import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker, workerShowId } from './helpers/auth';

const WIDTHS = [390, 820, 1024, 1366] as const;

async function gotoShow(
  page: Page,
  query: Record<string, string>,
  tab?: string,
): Promise<string> {
  const id = await workerShowId(page, query);
  if (!id) throw new Error(`show not seeded: ${JSON.stringify(query)}`);
  await page.goto(tab ? `/shows/${id}?tab=${tab}` : `/shows/${id}`);
  await page
    .locator('main')
    .getByText('Loading show…')
    .waitFor({ state: 'detached', timeout: 15000 });
  await expect(page.getByTestId('show-tab-bar')).toBeVisible({ timeout: 15000 });
  return id;
}

async function expectNoSideScroll(page: Page) {
  // html and body set overflow-x: hidden, so documentElement.scrollWidth
  // is pinned to the viewport; body (and main) hold any overflow.
  const overflow = await page.evaluate(() => {
    const main = document.querySelector('main');
    const scroll = Math.max(
      document.documentElement.scrollWidth,
      document.body.scrollWidth,
      main ? main.scrollWidth - main.clientWidth + window.innerWidth : 0,
    );
    return scroll - window.innerWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);
}

const PAST_RADIOHEAD = {
  headliner: 'Radiohead',
  venueName: 'Madison Square Garden',
  state: 'past',
};
const TICKETED_SWIFT = {
  headliner: 'Taylor Swift',
  venueName: 'Madison Square Garden',
  state: 'ticketed',
};

for (const width of WIDTHS) {
  test.describe(`show detail controls at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test.beforeEach(async ({ page }, testInfo) => {
      // The viewport is set here, so one project covers every width.
      test.skip(testInfo.project.name !== 'desktop-dark', 'widths set per describe');
      await loginAndSeedAsWorker(page);
    });

    test('overview: ticket, lineup and every show option', async ({ page }) => {
      await gotoShow(page, TICKETED_SWIFT);
      const main = page.locator('main');

      await expect(main.locator('h1')).toContainText('Taylor Swift');
      await expect(page.getByTestId('show-countdown')).toBeVisible();
      await expect(main.getByRole('link', { name: 'Shows', exact: true })).toBeVisible();
      for (const tab of ['overview', 'setlist', 'media', 'notes']) {
        await expect(page.getByTestId(`show-tab-${tab}`)).toBeVisible();
      }
      await expect(page.getByTestId('show-hero').getByRole('link', { name: /Madison Square Garden/ })).toBeVisible();
      await expect(page.getByTestId('venue-row')).toBeVisible();
      await expect(main.getByRole('link', { name: /Taylor Swift/ }).first()).toBeVisible();

      const options = page.getByRole('dialog', { name: 'Show options' });
      const option = async (testId: string) => {
        await page.getByTestId('show-actions-more').click();
        return options.getByTestId(testId);
      };

      await expect(await option('action-edit-show')).toBeVisible();
      // Not offered before the day of the show.
      await expect(options.getByTestId('action-mark-went')).toHaveCount(0);
      await expect(options.getByText('Add to calendar')).toBeVisible();
      for (const id of ['plan', 'mark-cancelled', 'delete-show']) {
        await expect(options.getByTestId(`action-${id}`)).toBeVisible();
      }
      await page.keyboard.press('Escape');
      await expect(options).toHaveCount(0);

      // Delete asks first, with focus on Cancel; Cancel and Escape leave the show alone.
      await (await option('action-delete-show')).click();
      await expect(page.getByTestId('delete-show-confirm')).toBeVisible();
      await page.getByTestId('delete-show-cancel').click();
      await expect(page.getByTestId('delete-show-modal')).toHaveCount(0);
      await (await option('action-delete-show')).click();
      await expect(page.getByTestId('delete-show-cancel')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('delete-show-modal')).toHaveCount(0);
      await expect(page.getByTestId('show-actions-more')).toBeFocused();
      await (await option('action-plan')).click();
      await expect(page.getByTestId('plan-form')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('show-actions-more')).toBeFocused();
      await expect(main.locator('h1')).toContainText('Taylor Swift');

      // Cancelled round trip: the ticket says so and the option flips.
      const status = page.getByTestId('show-status');
      const cancelled = await option('action-mark-cancelled');
      await expect(cancelled).toHaveText('Mark cancelled');
      await cancelled.click();
      await expect(status).toHaveText('Cancelled', { timeout: 10000 });
      const clear = await option('action-mark-cancelled');
      await expect(clear).toHaveText('Clear cancelled');
      await clear.click();
      await expect(status).toHaveText('Have tickets', { timeout: 10000 });

      await expectNoSideScroll(page);
    });

    test('setlist, media and notes tabs keep their controls', async ({ page }) => {
      await gotoShow(page, PAST_RADIOHEAD);

      await page.getByTestId('show-tab-setlist').click();
      await expect(page.getByTestId('setlist-actual-banner')).toBeVisible();
      await expect(page.getByTestId('actual-setlist-grid')).toBeVisible();
      await expectNoSideScroll(page);

      await page.getByTestId('show-tab-media').click();
      await expect(page.getByTestId('media-section')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Photo' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Video' })).toBeVisible();
      await expectNoSideScroll(page);

      await page.getByTestId('show-tab-notes').click();
      await expect(page.getByTestId('show-notes-textarea')).toBeVisible();
      await expect(page.getByTestId('notes-prompt-my-favorite-moment')).toBeVisible();
      await expectNoSideScroll(page);
    });

    test('song page: hero, stats and the show list', async ({ page }) => {
      await gotoShow(page, PAST_RADIOHEAD, 'setlist');
      const songLink = page.getByTestId('predicted-row-title-link').first();
      // Song links appear once the song ids resolve, after the setlist
      // itself has rendered.
      await expect(songLink).toBeVisible({ timeout: 15000 });
      await songLink.click();
      await page.waitForURL(/\/songs\//);
      const main = page.locator('main');
      await expect(main.locator('h1.display-title')).toBeVisible();
      await expect(main.getByText('Heard live', { exact: true })).toBeVisible();
      await expect(main.getByTestId('song-show-list')).toBeVisible();
      await expect(main.getByRole('link', { name: /Radiohead/ }).first()).toBeVisible();
      await expectNoSideScroll(page);
    });
  });
}
