import { test, expect, type Locator, type Page } from '@playwright/test';
import { PAST_ID, THEATRE_ID, UPCOMING_ID, stubShowDetail } from './show-detail-fixtures';

// Task 4.3 (M5 to M8): every show-detail, editor and media control is
// reachable at an iPhone, an iPad portrait and an iPad landscape size.
// "Reachable" = it scrolls into view, is visible, and its tap target is
// at least 44pt in both directions where the control is a button.
//
// The layout also has to land in the right shape per width: stacked
// under 600, a 720 column from 600, and the two-column split from 900.

const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844, layout: 'stacked' },
  { name: '820x1180', width: 820, height: 1180, layout: 'column' },
  { name: '1366x1024', width: 1366, height: 1024, layout: 'split' },
] as const;

async function reachable(target: Locator, opts: { minTarget?: boolean } = {}): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeVisible();
  if (opts.minTarget) {
    const box = await target.boundingBox();
    expect(box, 'control has a box').not.toBeNull();
    expect(box!.width, 'tap target width').toBeGreaterThanOrEqual(44);
    expect(box!.height, 'tap target height').toBeGreaterThanOrEqual(44);
  }
}

async function open(page: Page, path: string): Promise<void> {
  await stubShowDetail(page);
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

const tab = (page: Page, key: string): Locator => page.getByRole('tab').and(page.getByTestId(`show-tab-${key}`));

for (const vp of VIEWPORTS) {
  test.describe(`show detail controls at ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('overview: ticket, tabs, cards and every show option', async ({ page }) => {
      await open(page, `/show/${UPCOMING_ID}`);
      await expect(page.getByTestId(`show-detail-layout-${vp.layout}`)).toBeVisible();

      await reachable(page.getByTestId('show-tabs-header'));
      await reachable(page.getByTestId('show-stub'));
      await reachable(page.getByRole('button', { name: 'Back' }).first(), { minTarget: true });
      await reachable(page.getByTestId('show-detail-more').first(), { minTarget: true });
      await reachable(page.getByTestId('show-hero-venue'));
      for (const key of ['overview', 'setlist', 'media', 'notes']) {
        await reachable(tab(page, key));
      }
      const width = (await page.getByTestId('show-tabs-header').boundingBox())!.width;
      expect(width, 'the page keeps its column').toBeLessThanOrEqual(vp.layout === 'split' ? 1120 : 720);
      await reachable(page.getByTestId('action-open-tickets'), { minTarget: true });
      await reachable(page.getByTestId('edit-ticket'), { minTarget: true });
      await reachable(page.getByTestId('venue-row'), { minTarget: true });
      await reachable(page.getByText('Wolf Parade').first());
      await reachable(page.getByText('Rich Aucoin').first());

      await page.getByTestId('show-detail-more').click();
      for (const id of ['venue', 'artist', 'note', 'plan', 'edit-show', 'mark-cancelled']) {
        await reachable(page.getByTestId(`action-${id}`), { minTarget: true });
      }
      await reachable(page.getByText('Delete show'));
      // "I went" waits for the day of the show.
      await expect(page.getByTestId('action-mark-went')).toHaveCount(0);
    });

    test('overview: watching show offers "I have tickets"', async ({ page }) => {
      await open(page, `/show/${THEATRE_ID}`);
      await reachable(page.getByTestId('have-tickets-row'), { minTarget: true });
      await page.getByTestId('show-detail-more').click();
      await reachable(page.getByTestId('action-mark-sold-out'), { minTarget: true });
    });

    test('more opens the show action sheet', async ({ page }) => {
      await open(page, `/show/${UPCOMING_ID}`);
      await page.getByTestId('show-detail-more').first().click();
      await expect(page.getByTestId('show-action-sheet-body')).toBeVisible();
    });

    test('past show: attended, setlist, media and notes', async ({ page }) => {
      await open(page, `/show/${PAST_ID}`);
      await reachable(page.getByTestId('show-status'));
      await expect(page.getByTestId('show-status')).toHaveText(/attended/i);

      await tab(page, 'setlist').click();
      await reachable(page.getByTestId('show-tabs-header'));
      await reachable(page.getByTestId('predicted-setlist-row').first());
      if (vp.layout !== 'split') {
        // Collapsed header still carries back and more.
        await reachable(page.getByRole('button', { name: 'Back' }).first(), { minTarget: true });
        await reachable(page.getByTestId('show-detail-more').first(), { minTarget: true });
      }

      await tab(page, 'media').click();
      await reachable(page.getByRole('button', { name: 'Add more photos' }));
      await reachable(page.getByLabel('Opening song', { exact: true }).first());

      await tab(page, 'notes').click();
      await reachable(page.getByTestId('show-notes-textarea'));
    });

    test('editors and viewer', async ({ page }) => {
      await open(page, `/show/${PAST_ID}/edit`);
      await expect(page.getByText('Edit show', { exact: true }).first()).toBeVisible();
      await reachable(page.getByRole('button', { name: 'Back' }).first(), { minTarget: true });
      await reachable(page.getByRole('button', { name: 'Save' }), { minTarget: true });

      await open(page, `/show/${PAST_ID}/setlist`);
      await reachable(page.getByRole('button', { name: 'Save' }), { minTarget: true });
      await reachable(page.getByRole('button', { name: 'Add track' }), { minTarget: true });
      await reachable(page.getByRole('button', { name: 'Add encore track' }), { minTarget: true });

      await open(page, `/show/${PAST_ID}/upload`);
      await reachable(page.getByRole('button', { name: 'Close' }), { minTarget: true });
      await reachable(page.getByRole('button', { name: 'Pick photos from library' }), { minTarget: true });
      await reachable(page.getByRole('button', { name: 'Take photo with camera' }), { minTarget: true });

      await open(page, `/show/${PAST_ID}/tag/media-1`);
      await reachable(page.getByRole('button', { name: 'Close' }), { minTarget: true });
      await reachable(page.getByRole('checkbox').first(), { minTarget: true });
      await reachable(page.getByRole('button', { name: 'Save' }), { minTarget: true });

      await open(page, `/media/media-1?showId=${PAST_ID}`);
      await reachable(page.getByRole('button', { name: 'Close' }), { minTarget: true });
      await reachable(page.getByRole('button', { name: 'Tag performers' }), { minTarget: true });
    });
  });
}

// Crossing 900pt swaps the stacked/column tree for the two-column split.
// The active tab and the open More sheet live above that switch, so an
// iPad rotation keeps both.
test.describe('show detail rotation', () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test('820x1180 -> 1180x820 keeps the tab and the open sheet', async ({ page }) => {
    await open(page, `/show/${PAST_ID}`);
    await expect(page.getByTestId('show-detail-layout-column')).toBeVisible();
    await tab(page, 'setlist').click();
    await expect(page.getByTestId('predicted-setlist-row').first()).toBeVisible();
    await page.getByTestId('show-detail-more').first().click();
    await expect(page.getByTestId('show-action-sheet-body')).toBeVisible();

    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(page.getByTestId('show-detail-layout-split')).toBeVisible();
    await expect(page.getByTestId('show-action-sheet-body')).toBeVisible();
    await expect(page.getByTestId('predicted-setlist-row').first()).toBeVisible();

    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(page.getByTestId('show-detail-layout-column')).toBeVisible();
    await expect(page.getByTestId('predicted-setlist-row').first()).toBeVisible();
  });
});
