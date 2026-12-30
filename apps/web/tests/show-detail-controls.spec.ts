/**
 * Datebook Task 2.4: every control on the show page and the song page is
 * reachable at 390, 820, 1024 and 1366 wide (one width per class), and
 * nothing scrolls sideways.
 * Under 600 the show actions sit in a bottom bar, with the secondary ones
 * behind "More".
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

    test('overview: ticket header, stats, lineup and every action', async ({ page }) => {
      await gotoShow(page, TICKETED_SWIFT);
      const main = page.locator('main');

      await expect(main.locator('h1')).toContainText('Taylor Swift');
      await expect(page.getByTestId('show-countdown')).toBeVisible();
      await expect(main.getByRole('link', { name: 'Shows', exact: true })).toBeVisible();
      for (const tab of ['overview', 'setlist', 'media', 'notes']) {
        await expect(page.getByTestId(`show-tab-${tab}`)).toBeVisible();
      }
      await expect(
        page.getByTestId('show-stat-row').getByRole('link', { name: /Madison Square Garden/ }),
      ).toBeVisible();
      await expect(main.getByRole('link', { name: /Taylor Swift/ }).first()).toBeVisible();

      // Not offered before the day of the show.
      await expect(page.getByRole('button', { name: 'I went' })).toHaveCount(0);
      await expect(page.getByTestId('action-edit-show')).toBeVisible();

      if (width < 600) {
        await expect(page.getByTestId('show-action-bar')).toBeVisible();
        await page.getByTestId('show-actions-more').click();
        const sheet = page.getByRole('dialog', { name: 'Show actions' });
        await expect(sheet).toBeVisible();
        await expect(sheet.getByTestId('add-to-calendar')).toBeVisible();
        await expect(sheet.getByTestId('action-mark-sold-out')).toBeVisible();
        await expect(sheet.getByTestId('action-mark-cancelled')).toBeVisible();
        await sheet.getByTestId('action-delete-show').click();
      } else {
        await expect(page.getByTestId('show-action-bar')).toHaveCount(0);
        await expect(page.getByTestId('add-to-calendar')).toBeVisible();
        await expect(page.getByTestId('action-mark-sold-out')).toBeVisible();
        await expect(page.getByTestId('action-mark-cancelled')).toBeVisible();
        await page.getByTestId('action-delete-show').click();
      }

      // Delete opens the confirm; Cancel leaves the show alone.
      await expect(page.getByTestId('delete-show-modal')).toBeVisible();
      await expect(page.getByTestId('delete-show-confirm')).toBeVisible();
      await page.getByTestId('delete-show-cancel').click();
      await expect(page.getByTestId('delete-show-modal')).toHaveCount(0);
      await expect(main.locator('h1')).toContainText('Taylor Swift');

      // A secondary action: inline from 600 up, behind More under 600.
      const secondary = async (testId: string) => {
        if (width < 600) {
          await page.getByTestId('show-actions-more').click();
          return page.getByRole('dialog', { name: 'Show actions' }).getByTestId(testId);
        }
        return page.getByTestId(testId);
      };

      // The confirm opens with focus on Cancel, and Escape dismisses it.
      await (await secondary('action-delete-show')).click();
      await expect(page.getByTestId('delete-show-cancel')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('delete-show-modal')).toHaveCount(0);

      // Sold out round trip: the ticket gains a tag and the action flips.
      const markSoldOut = await secondary('action-mark-sold-out');
      await expect(markSoldOut).toHaveText('Mark sold out');
      await markSoldOut.click();
      await expect(page.getByTestId('ticket-status-sold_out')).toBeVisible({ timeout: 10000 });
      const clearSoldOut = await secondary('action-mark-sold-out');
      await expect(clearSoldOut).toHaveText('Clear sold out');
      await clearSoldOut.click();
      await expect(page.getByTestId('ticket-status-sold_out')).toHaveCount(0, { timeout: 10000 });

      if (width < 600) {
        // Escape dismisses the sheet too.
        await page.getByTestId('show-actions-more').click();
        await expect(page.getByRole('dialog', { name: 'Show actions' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog', { name: 'Show actions' })).toHaveCount(0);
      }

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
