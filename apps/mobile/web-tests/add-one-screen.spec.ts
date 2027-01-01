import { formatDateMedium } from '@showbook/shared';
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { daysFromToday } from './fixture-dates';

// The Add tab as one screen: the form with a chat bar docked at the
// bottom. Covers the date status line, Got tickets? for an upcoming
// date, the destination save label, and chat filling the form without
// saving. Writes PNGs to MOBILE_SHOTS_DIR (default ./web-tests/.screenshots).

// Relative to today so Upcoming stays upcoming whenever this runs. The
// past date is 1100 days back, which always reads "3 years ago".
const FUTURE = daysFromToday(60);
const PAST = daysFromToday(-1100);

const OUT_DIR = process.env.MOBILE_SHOTS_DIR ?? join(__dirname, '.screenshots');

const SESSION = {
  token: 'add-one-screen-token',
  user: { id: 'add-user', email: 'add@showbook.dev', name: 'Add Shim', image: null },
};

const PARSED = {
  headliner: 'Wolf Parade',
  venue_hint: 'Castro Theatre',
  date_hint: FUTURE,
  seat_hint: null,
  kind_hint: 'concert',
};

const TM_MATCH = {
  tmEventId: 'tm-wolf',
  name: 'Wolf Parade',
  date: FUTURE,
  venueName: 'Castro Theatre',
  venueCity: 'San Francisco',
  kind: 'concert',
  performers: [
    { name: 'Wolf Parade', tmAttractionId: 'a1', imageUrl: null },
    { name: 'Charlotte Cornfield', tmAttractionId: 'a2', imageUrl: null },
  ],
};

async function setup(page: Page): Promise<{ calls: string[]; errors: string[] }> {
  const calls: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.addInitScript(
    ({ token, userJson }) => {
      window.localStorage.setItem('secureStore::showbook.auth.token', token);
      window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
      window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    },
    { token: SESSION.token, userJson: JSON.stringify(SESSION.user) },
  );

  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const base = (url.pathname.split('/api/trpc/')[1] ?? '').split('?')[0] ?? '';
    const isBatch = url.searchParams.get('batch') === '1';
    const procs = isBatch ? base.split(',') : [base];
    const results = procs.map((proc) => {
      calls.push(proc);
      // Already agreed to AI; ai-consent.spec.ts covers the question.
      if (proc === 'preferences.get') {
        return { result: { data: { json: { preferences: { acceptedAiAt: '2026-12-30T00:00:00.000Z' }, regions: [] } } } };
      }
      if (proc === 'enrichment.parseChat') return { result: { data: { json: PARSED } } };
      if (proc === 'enrichment.searchTM') return { result: { data: { json: [TM_MATCH] } } };
      if (proc === 'shows.create') return { result: { data: { json: { id: 'show-new' } } } };
      if (proc === 'enrichment.summarizeShowSaved') {
        return { result: { data: { json: { message: 'Wolf Parade at the Castro is in the books.' } } } };
      }
      if (proc === 'venues.search' || proc === 'enrichment.searchPlaces') {
        return { result: { data: { json: [] } } };
      }
      return { result: { data: { json: null } } };
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(isBatch ? results : results[0]),
    });
  });

  await page.goto('/add');
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Add a show', { exact: true }).first()).toBeVisible({
    timeout: 15_000,
  });
  return { calls, errors };
}

const dateInput = (page: Page) => page.locator('[data-testid="date-input"]').first();
const saveButton = (page: Page) => page.getByTestId('save-show');

test.describe('mobile web — Add one screen', () => {
  test.beforeAll(() => mkdirSync(OUT_DIR, { recursive: true }));

  test('date decides the destination and asks about tickets', async ({ page }) => {
    const { errors } = await setup(page);

    await expect(page.getByTestId('add-timing-status')).toHaveText(
      'Logbook or Upcoming, from the date',
    );
    await expect(saveButton(page)).toHaveText('Add show');
    await expect(page.getByTestId('add-chat-dock')).toBeVisible();
    await page.screenshot({ path: join(OUT_DIR, 'add-empty.png') });

    await dateInput(page).fill(FUTURE);
    await expect(page.getByTestId('add-timing-status')).toContainText('→ Upcoming');
    await expect(page.getByText('GOT TICKETS?')).toBeVisible();
    await expect(saveButton(page)).toHaveText('Add to Upcoming');
    await page.screenshot({ path: join(OUT_DIR, 'add-upcoming.png') });

    const notYet = page.getByRole('radio', { name: 'Not yet' });
    await expect(page.getByText('Just saving it')).toBeVisible();
    await notYet.click();
    await expect(notYet).toBeChecked();
    await expect(page.getByRole('radio', { name: 'Yes', exact: true })).not.toBeChecked();

    await dateInput(page).fill(PAST);
    await expect(page.getByTestId('add-timing-status')).toHaveText('3 years ago → Logbook');
    await expect(page.getByText('GOT TICKETS?')).toHaveCount(0);
    await expect(saveButton(page)).toHaveText('Add to Logbook');
    await page.screenshot({ path: join(OUT_DIR, 'add-past.png') });

    expect(errors).toEqual([]);
  });

  test('chat fills the form and never saves', async ({ page }) => {
    const { calls, errors } = await setup(page);

    await page.getByTestId('add-chat-input').fill('wolf parade at the castro in two months');
    await page.getByTestId('add-chat-send').click();

    await expect(page.getByTestId('add-chat-thread')).toBeVisible();
    await expect(page.getByText(`Filled in the form: Wolf Parade · Castro Theatre · ${FUTURE}.`, { exact: false })).toBeVisible();
    await expect(page.getByTestId('chat-tm-match')).toBeVisible();
    await expect(page.locator('input[value="Wolf Parade"]').first()).toHaveCount(1);
    await expect(dateInput(page)).toHaveValue(formatDateMedium(FUTURE));
    await expect(saveButton(page)).toHaveText('Add to Upcoming');
    await page.screenshot({ path: join(OUT_DIR, 'add-chat-expanded.png') });

    await page.getByTestId('chat-tm-match').click();
    await expect(page.getByText(/from Ticketmaster\. Check the rest, then save\./)).toBeVisible();

    await page.getByTestId('add-chat-collapse').click();
    await expect(page.getByTestId('add-chat-thread')).toHaveCount(0);
    await page.screenshot({ path: join(OUT_DIR, 'add-after-tm-pick.png') });

    expect(calls).not.toContain('shows.create');
    expect(errors).toEqual([]);
  });

  test('lineup row actions live in the More sheet', async ({ page }) => {
    const { errors } = await setup(page);

    await page.getByTestId('add-chat-input').fill('wolf parade at the castro in two months');
    await page.getByTestId('add-chat-send').click();
    await page.getByTestId('chat-tm-match').click();
    await page.getByTestId('add-chat-collapse').click();

    // A concert's lineup holds the support acts; the headliner is the title.
    const more = page.locator('[data-testid^="lineup-editor-more-"]');
    await expect(more).toHaveCount(1);
    await expect(more.first()).toHaveAccessibleName('More actions for Charlotte Cornfield');

    await page.getByTestId('lineup-editor-add').click();
    await expect(more).toHaveCount(2);
    await expect(more.nth(1)).toHaveAccessibleName('More actions for this artist');

    await more.first().click();
    const sheet = page.getByTestId('lineup-editor-row-sheet');
    await expect(sheet.getByRole('button', { name: 'Change artist' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Move down' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Move up' })).toHaveCount(0);
    await page.screenshot({ path: join(OUT_DIR, 'add-lineup-sheet.png') });
    await sheet.getByRole('button', { name: 'Move down' }).click();
    await expect(more.first()).toHaveAccessibleName('More actions for this artist');
    await expect(more.nth(1)).toHaveAccessibleName('More actions for Charlotte Cornfield');

    await more.nth(1).click();
    await page
      .getByTestId('lineup-editor-row-sheet')
      .getByRole('button', { name: 'Remove from lineup' })
      .click();
    await expect(more).toHaveCount(1);
    await expect(more.first()).toHaveAccessibleName('More actions for this artist');

    expect(errors).toEqual([]);
  });

  test('a festival reads a poster and a theatre show reads a playbill', async ({ page }) => {
    const { errors } = await setup(page);

    await page.getByRole('radio', { name: 'Festival', exact: true }).first().click();
    await page.getByTestId('extract-lineup-from-poster').click();
    const pickPoster = page.getByRole('button', { name: 'Pick a poster image' });
    await expect(pickPoster).toBeVisible();
    // react-native-web only acts on Escape once the modal has role=dialog.
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(pickPoster).toHaveCount(0);

    await page.getByRole('radio', { name: 'Theatre', exact: true }).first().click();
    await expect(page.getByTestId('extract-lineup-from-poster')).toHaveCount(0);
    await page.getByTestId('extract-cast-from-playbill').click();
    const pickPlaybill = page.getByRole('button', { name: 'Pick a playbill image' });
    await expect(pickPlaybill).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(pickPlaybill).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('medium width floats the chat dock under a 640 column', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const { errors } = await setup(page);
    const dock = await page.getByTestId('add-chat-dock').boundingBox();
    expect(dock).not.toBeNull();
    expect(Math.round(dock!.width)).toBeLessThanOrEqual(640);
    await expect(page.getByTestId('add-side-column')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('tablet width shows the live preview beside the form', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 1024 });
    const { errors } = await setup(page);
    await expect(page.getByTestId('add-side-column')).toBeVisible();
    const preview = page.getByTestId('add-preview-ticket');
    await expect(preview).toContainText('New concert');
    await expect(preview).toContainText('The date decides where it goes');

    await page.getByTestId('title-input').fill('Wolf Parade');
    await dateInput(page).fill(FUTURE);
    await expect(preview).toContainText('Wolf Parade');
    await expect(preview).toContainText('Upcoming');
    await expect(page.getByText('Fill it in by chat')).toBeVisible();
    await page.screenshot({ path: join(OUT_DIR, 'add-tablet.png') });
    expect(errors).toEqual([]);
  });

  test('rotating across 900pt keeps the chat thread and the form', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const { errors } = await setup(page);
    await page.getByTestId('add-chat-input').fill('wolf parade at the castro in two months');
    await page.getByTestId('add-chat-send').click();
    const filled = page.getByText('Filled in the form: Wolf Parade', { exact: false });
    await expect(filled).toBeVisible();
    await page.getByTestId('add-chat-input').fill('half-typed note');

    await page.setViewportSize({ width: 1366, height: 1024 });
    await expect(page.getByTestId('add-side-column')).toBeVisible();
    await expect(filled).toBeVisible();
    await expect(page.getByTestId('chat-tm-match')).toBeVisible();
    await expect(page.getByTestId('add-chat-input')).toHaveValue('half-typed note');

    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(page.getByTestId('add-side-column')).toHaveCount(0);
    await expect(page.getByTestId('add-chat-input')).toHaveValue('half-typed note');
    await expect(page.locator('input[value="Wolf Parade"]').first()).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  // The browser has no on-screen keyboard; a short window squeezes the dock the
  // same way. The thread gives up the height, never the composer.
  test('a short window shrinks the chat thread and keeps the composer in view', async ({ page }) => {
    const { errors } = await setup(page);
    await page.getByTestId('add-chat-input').fill('wolf parade at the castro in two months');
    await page.getByTestId('add-chat-send').click();
    await expect(page.getByTestId('chat-tm-match')).toHaveCount(1);

    await page.setViewportSize({ width: 390, height: 300 });
    await expect
      .poll(async () => {
        const send = await page.getByTestId('add-chat-send').boundingBox();
        const tab = await page.getByTestId('add-tab').boundingBox();
        return send && tab ? tab.y - (send.y + send.height) : -1;
      })
      .toBeGreaterThanOrEqual(0);
    expect(errors).toEqual([]);
  });

  test('saving in place clears the form and confirms', async ({ page }) => {
    const { calls, errors } = await setup(page);

    await page.getByTestId('title-input').fill('Wolf Parade');
    await page.locator('input[placeholder="Search venues"]').first().fill('Castro Theatre');
    await dateInput(page).fill(PAST);
    await saveButton(page).click();

    await expect(page.getByTestId('add-saved-confirmation')).toBeVisible();
    await expect(page.getByText('Wolf Parade at the Castro is in the books.')).toBeVisible();
    await expect(page.getByTestId('title-input')).toHaveValue('');
    await expect(saveButton(page)).toHaveText('Add show');
    expect(calls).toContain('shows.create');
    await page.screenshot({ path: join(OUT_DIR, 'add-saved.png') });

    expect(errors).toEqual([]);
  });

  test('a Wallet pass saves with the start it gave', async ({ page }) => {
    await setup(page);
    const pass = {
      source: 'wallet', walletSerial: 'w-1', walletPassType: 'pass.x', walletDate: FUTURE, walletTime: '19:30',
      headliner: 'Wolf Parade', venueHint: 'Castro Theatre', dateHint: FUTURE, kindHint: 'concert',
    };
    await page.goto(`/add/form?${new URLSearchParams(pass)}`);
    await expect(page.getByTestId('import-source-banner-wallet')).toBeVisible();
    const sent = page.waitForRequest((r) => r.url().includes('shows.create'));
    await saveButton(page).click();
    const body = (await sent).postData() ?? '';
    expect(body).toContain('"startTime":"19:30"');
    expect(body).toContain('"serialNumber":"w-1"');
  });
});
