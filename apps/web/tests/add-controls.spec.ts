/**
 * Datebook Add (Task 2.5): every control the Add page had before the
 * rebuild is still reachable at each web width class — compact (390),
 * medium (820), expanded (1024) and wide (1366) — for all four kinds and
 * edit mode. "Reachable" means it can be scrolled into view and is
 * visible, not covered by the docked chat.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { loginAndSeedAsWorker, workerShowId } from './helpers/auth';

// The first login against a cold production server can be slow.
test.describe.configure({ timeout: 60_000 });

const WIDTHS = [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1024, height: 768 },
  { width: 1366, height: 1024 },
];

/** Scroll into view, then check it is visible and not under the dock. */
async function reachable(page: Page, loc: Locator, name: string) {
  await expect(loc, name).toBeAttached();
  await loc.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
  await expect(loc, name).toBeVisible();
  const box = await loc.boundingBox();
  expect(box, `${name} has a box`).not.toBeNull();
  const dock = page.locator('main .add-page--add .add-assist');
  const inForm = await loc.evaluate((el) => !el.closest('.add-assist'));
  if (inForm && (await dock.count()) > 0) {
    const docked = await dock.evaluate((el) => getComputedStyle(el).position === 'sticky');
    if (docked) {
      const dockBox = await dock.boundingBox();
      // Something above the dock, or the dock has reached its own slot
      // at the end of the page.
      // The whole control, not just its top edge, sits above the dock.
      expect(box!.y + box!.height, `${name} is under the chat dock`).toBeLessThanOrEqual(dockBox!.y);
    }
  }
}

async function pickKind(page: Page, kind: RegExp) {
  await page.locator('main .add-kinds').getByRole('button', { name: kind }).click();
}

test('Gmail receipts opens the inbox import, but never drops a filled-in form', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-dark', 'one width is enough');
  await loginAndSeedAsWorker(page);
  await page.goto('/add');
  const gmail = page.locator('main').getByRole('button', { name: /Gmail receipts/ });

  // With something in the form it stays here, and what was typed is kept.
  await page.locator('main').getByLabel(/^Notes/).fill('Row C');
  await gmail.click();
  await expect(page.getByTestId('add-gmail-results')).toContainText('Add the artist or title first');
  await expect(page.locator('main').getByLabel(/^Notes/)).toHaveValue('Row C');

  await page.locator('main').getByLabel(/^Notes/).fill('');
  await gmail.click();
  const dialog = page.getByRole('dialog', { name: 'Import from Gmail' });
  await expect(dialog.getByTestId('gmail-consent-continue')).toBeVisible();
  await expect(page).toHaveURL(/\/shows\?view=past$/);
});

for (const size of WIDTHS) {
  test.describe(`Add controls at ${size.width}px`, () => {
    test.beforeEach(async ({ page }, testInfo) => {
      // Each width is set here, so one project is enough.
      test.skip(testInfo.project.name !== 'desktop-dark', 'widths are set per test');
      await page.setViewportSize(size);
      await loginAndSeedAsWorker(page);
    });

    test('concert: import, what, where, when, details, commit and chat', async ({ page }) => {
      await page.goto('/add');
      await expect(page.locator('main h1')).toHaveText('Add a show');

      for (const label of [/Ticketmaster URL/, /PDF ticket/, /Gmail receipts/]) {
        await reachable(page, page.locator('main').getByRole('button', { name: label }), String(label));
      }
      await page.locator('main').getByRole('button', { name: /Ticketmaster URL/ }).click();
      await reachable(page, page.locator('main').getByLabel('Ticketmaster URL'), 'URL field');
      await reachable(page, page.locator('main').getByRole('button', { name: 'Import', exact: true }), 'Import');

      for (const kind of ['Concert', 'Theatre', 'Comedy', 'Festival']) {
        await reachable(page, page.locator('main .add-kinds').getByRole('button', { name: kind, exact: true }), kind);
      }
      await reachable(page, page.locator('main').getByPlaceholder('Search for an artist or show...'), 'headliner');
      await reachable(page, page.locator('main').getByPlaceholder('search artists...'), 'add artist');
      await reachable(page, page.locator('main').getByPlaceholder('Search for a venue...'), 'venue');
      await reachable(page, page.locator('main input[type="date"]').first(), 'date');
      await reachable(page, page.locator('main').getByTestId('add-timing-status'), 'goes to');

      await page.locator('main input[type="date"]').first().fill('2099-02-07');
      await reachable(page, page.locator('main').getByTestId('add-tickets-yes'), 'tickets yes');
      await reachable(page, page.locator('main').getByTestId('add-tickets-no'), 'tickets no');

      await reachable(page, page.locator('main').getByPlaceholder('e.g. Romance World Tour'), 'tour');
      await reachable(page, page.locator('main').getByLabel(/^Notes/), 'notes');
      const more = page.locator('main').getByRole('button', { name: /More details/ });
      await reachable(page, more, 'more details');
      await more.click();
      await reachable(page, page.locator('main').getByPlaceholder('e.g. ORCH L · 14'), 'seat');
      await reachable(page, page.locator('main').getByLabel(/^Tickets/), 'ticket count');
      await reachable(page, page.locator('main').getByLabel(/^Total cost/), 'total cost');

      await reachable(page, page.locator('main').getByRole('button', { name: 'Cancel' }), 'cancel');
      await reachable(page, page.locator('main').getByTestId('add-save'), 'save');
      await expect(page.locator('main').getByTestId('add-save')).toHaveText(/Add to Upcoming/);

      // Chat: composer, attach and send are on screen without scrolling
      // under 900 (docked) and in the side column above.
      const composer = page.locator('main').getByPlaceholder(/Describe your show/i);
      await composer.scrollIntoViewIfNeeded();
      await expect(composer).toBeInViewport();
      await expect(page.locator('main').getByRole('button', { name: 'Attach a festival poster or schedule' })).toBeVisible();
      await expect(page.locator('main').getByRole('button', { name: 'Send' })).toBeVisible();
      await expect(page.locator('main').getByTestId('chat-suggestion').first()).toBeVisible();
      if (size.width < 900) {
        await expect(page.locator('main').getByTestId('add-chat-toggle')).toBeVisible();
      }

      // The preview ticket follows the form under 900 and sits in the
      // side column above.
      await reachable(page, page.locator('main').getByTestId('live-preview-compact'), 'preview');

      // A past concert opens the setlist and photos sections.
      await pickKind(page, /^Concert$/);
      await page.locator('main input[type="date"]').first().fill('2024-01-15');
      await page.locator('main').getByPlaceholder('Search for an artist or show...').fill('Radiohead');
      await page.locator('main').getByText(/Use "Radiohead"/).click();
      await reachable(page, page.locator('main').getByTestId('setlist-section'), 'setlist');
      await reachable(page, page.locator('main').getByTestId('search-setlist-radiohead'), 'search setlist');
      await reachable(page, page.locator('main').getByRole('button', { name: 'Photo', exact: true }), 'add photo');
      await reachable(page, page.locator('main').getByRole('button', { name: 'Video', exact: true }), 'add video');
      await expect(page.locator('main').getByTestId('add-save')).toHaveText(/Add to Logbook/);
    });

    test('festival: name, poster, end date', async ({ page }) => {
      await page.goto('/add');
      await pickKind(page, /^Festival$/);
      await reachable(page, page.locator('main').getByPlaceholder(/Governors Ball, Coachella/), 'festival name');
      await reachable(page, page.locator('main').getByRole('button', { name: 'Upload poster' }), 'upload poster');
      await reachable(page, page.locator('main').getByLabel('End Date'), 'end date');
      await expect(page.locator('main').getByPlaceholder('e.g. Romance World Tour')).toHaveCount(0);
      await expect(page.locator('main h2', { hasText: 'Where and when' })).toBeVisible();
    });

    test('theatre: title, cast and playbill', async ({ page }) => {
      await page.goto('/add');
      await pickKind(page, /^Theatre$/);
      await reachable(page, page.locator('main').getByPlaceholder(/Wicked, Hamilton/), 'show title');
      await reachable(page, page.locator('main').getByPlaceholder('search cast...'), 'cast search');
      await reachable(page, page.locator('main').getByText('Upload playbill'), 'playbill');
      await expect(page.locator('main input[type="file"][accept^="image"]').first()).toBeAttached();
    });

    test('comedy: opener', async ({ page }) => {
      await page.goto('/add');
      await pickKind(page, /^Comedy$/);
      await reachable(page, page.locator('main').getByPlaceholder('Opening act name'), 'opener');
    });

    test('a support act gets a role control and a Remove button', async ({ page }) => {
      await page.goto('/add');
      const add = page.locator('main').getByPlaceholder('search artists...');
      await add.fill('Opening Band');
      await add.press('Enter');
      const row = page.locator('main').getByTestId('add-lineup-row').first();
      await reachable(page, row, 'lineup row');
      const role = row.getByRole('group', { name: 'Role for Opening Band' });
      await expect(role.getByRole('button', { name: 'Support' })).toHaveAttribute('aria-pressed', 'true');
      // Pressing the option already chosen changes nothing.
      await role.getByRole('button', { name: 'Support' }).click();
      await expect(role.getByRole('button', { name: 'Support' })).toHaveAttribute('aria-pressed', 'true');
      await expect(role.getByRole('button', { name: 'Headliner' })).toHaveAttribute('aria-pressed', 'false');
      await role.getByRole('button', { name: 'Headliner' }).click();
      await expect(role.getByRole('button', { name: 'Headliner' })).toHaveAttribute('aria-pressed', 'true');
      await row.getByRole('button', { name: 'Remove Opening Band' }).click();
      await expect(page.locator('main').getByTestId('add-lineup-row')).toHaveCount(0);
    });

    test('edit mode: form, preview and save, no chat', async ({ page }) => {
      const id = await workerShowId(page, {
        headliner: 'Radiohead',
        venueName: 'Madison Square Garden',
        state: 'past',
      });
      if (!id) throw new Error('Radiohead @ MSG show not seeded');
      await page.goto(`/add?editId=${id}`);
      await expect(page.locator('main h1')).toHaveText('Edit show', { timeout: 15000 });
      await expect(page.locator('main').getByPlaceholder('Search for an artist or show...')).toHaveValue('Radiohead', { timeout: 15000 });
      await reachable(page, page.locator('main').getByTestId('live-preview'), 'preview');
      await reachable(page, page.locator('main').getByRole('button', { name: 'Save changes' }), 'save changes');
      await reachable(page, page.locator('main').getByRole('button', { name: 'Cancel' }), 'cancel');
      await expect(page.locator('main').getByPlaceholder(/Describe your show/i)).toHaveCount(0);
      await expect(page.locator('main').getByRole('button', { name: /Ticketmaster URL/ })).toHaveCount(0);
    });
  });
}
