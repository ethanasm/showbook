import { formatDateMedium } from '@showbook/shared';
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openChat, openMore, openTicketStep } from './add-helpers';
import { daysFromToday } from './fixture-dates';

// Add a show in two steps, with import and chat closed until asked for.
// Covers what each step asks, what each button saves, and chat filling the
// form without saving. Writes PNGs to MOBILE_SHOTS_DIR (default ./web-tests/.screenshots).

// Relative to today so Upcoming stays upcoming whenever this runs. The
// past date is 1100 days back, which always reads "3 years ago".
const FUTURE = daysFromToday(60);
const OTHER_DAY = daysFromToday(61);
const PAST = daysFromToday(-1100);

const OUT_DIR = process.env.MOBILE_SHOTS_DIR ?? join(__dirname, '.screenshots');

const SESSION = {
  token: 'add-two-steps-token',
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
const quickSave = (page: Page) => page.getByTestId('add-quick-save');

async function fillEssentials(page: Page, date = FUTURE) {
  await page.getByTestId('title-input').fill('Wolf Parade');
  await page.getByTestId('venue-typeahead-input').fill('Castro Theatre');
  await dateInput(page).fill(date);
}

/** What `shows.create` was sent once `save` is tapped. */
async function sentBy(page: Page, save: () => Promise<void>): Promise<Record<string, unknown>> {
  const request = page.waitForRequest((q) => q.url().includes('shows.create'));
  await save();
  const body = JSON.parse((await request).postData() ?? '{}') as Record<string, { json: Record<string, unknown> }>;
  return (body['0'] ?? (body as never)).json;
}

test.describe('mobile web — Add in two steps', () => {
  test.beforeAll(() => mkdirSync(OUT_DIR, { recursive: true }));

  test('two steps: the show, then the ticket and a note', async ({ page }) => {
    const { calls, errors } = await setup(page);
    await expect(page.getByTestId('add-chat-dock')).toHaveCount(0);
    await expect(page.getByTestId('add-import')).toHaveCount(0);
    await expect(quickSave(page)).toHaveText('Save watch');
    // Both ways on are on the first screen.
    await expect(quickSave(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('add-continue')).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: join(OUT_DIR, 'add-empty.png') });

    await page.getByTestId('add-continue').click();
    await expect(page.getByText('Add an artist')).toBeVisible();
    await expect(page.getByText('Pick or enter a venue')).toBeVisible();

    await fillEssentials(page);
    await page.getByTestId('time-input').fill('7:30');
    await page.getByTestId('add-continue').click();
    await expect(page.getByText('Try 7:30 PM')).toBeVisible();
    await page.getByTestId('time-input').fill('7:30 pm');
    await openTicketStep(page);

    const preview = page.getByTestId('add-preview-ticket');
    await expect(preview).toContainText('Wolf Parade');
    await expect(preview).toContainText('Watching');
    await expect(preview).toContainText('7:30 PM');
    await expect(saveButton(page)).toHaveText('Save watch');
    await expect(page.getByTestId('seat-input')).toHaveCount(0);
    await page.getByTestId('notes-input').fill('Meet Zoe inside');

    await page.getByTestId('add-have-tickets').click();
    await page.getByTestId('seat-input').fill('GA');
    await expect(preview).toContainText('Have tickets');
    await expect(saveButton(page)).toHaveText('Save ticket');
    await page.screenshot({ path: join(OUT_DIR, 'add-upcoming.png') });

    // Back and forth keeps both halves.
    await page.getByTestId('add-back').click();
    await expect(page.getByTestId('title-input')).toHaveValue('Wolf Parade');
    await openTicketStep(page);
    await expect(page.getByTestId('notes-input')).toHaveValue('Meet Zoe inside');
    expect(calls).not.toContain('shows.create');

    const sent = await sentBy(page, () => saveButton(page).click());
    expect(sent).toMatchObject({
      date: FUTURE, hasTickets: true, seat: 'GA', notes: 'Meet Zoe inside', sourceRefs: { startTime: '19:30' },
    });
    expect(errors).toEqual([]);
  });

  test('a past date asks nothing and goes to the Logbook', async ({ page }) => {
    const { errors } = await setup(page);
    await fillEssentials(page, PAST);
    await expect(quickSave(page)).toHaveText('Add to Logbook');
    await openTicketStep(page);
    await expect(page.getByTestId('add-have-tickets')).toHaveCount(0);
    await expect(page.getByTestId('seat-input')).toBeVisible();
    await expect(page.getByTestId('add-preview-ticket')).toContainText('3 years ago');
    await expect(saveButton(page)).toHaveText('Add to Logbook');
    await page.screenshot({ path: join(OUT_DIR, 'add-past.png') });
    expect(errors).toEqual([]);
  });

  test('a show is watched before its night is picked', async ({ page }) => {
    await setup(page);
    await fillEssentials(page);
    const later = page.getByTestId('add-date-later');
    await later.click();
    await expect(later).toBeChecked();
    await expect(dateInput(page)).toHaveValue('');
    // A date typed after all ends it.
    await dateInput(page).fill(FUTURE);
    await expect(later).not.toBeChecked();
    await later.click();
    const sent = await sentBy(page, () => quickSave(page).click());
    expect(sent.date).toBeNull();
    expect(sent).not.toHaveProperty('hasTickets');
    await expect(page.getByTestId('add-saved-confirmation')).toBeVisible();
  });

  test('a seat and count typed before unticking the ticket stay behind', async ({ page }) => {
    await setup(page);
    await fillEssentials(page);
    await openTicketStep(page);
    await page.getByTestId('add-have-tickets').click();
    await page.getByTestId('seat-input').fill('Row Q');
    // A count we can't take is asked for again, on this step.
    await page.getByTestId('ticket-count-input').fill('0');
    await saveButton(page).click();
    await expect(page.getByText('Tickets must be at least 1.')).toBeVisible();
    await page.getByTestId('add-have-tickets').click();
    const sent = await sentBy(page, () => saveButton(page).click());
    expect(sent.hasTickets).toBe(false);
    expect(sent).not.toHaveProperty('seat');
  });

  test('import opens its sources and leaves the form alone', async ({ page }) => {
    await setup(page);
    await page.getByTestId('title-input').fill('Wolf Parade');
    await page.getByTestId('add-import-open').click();
    await expect(page.getByTestId('add-festival-poster')).toBeVisible();
    await page.getByTestId('import-by-hand').click();
    await expect(page.getByTestId('add-festival-poster')).toHaveCount(0);
    await page.getByTestId('add-import-open').click();
    await page.getByTestId('add-email-import').click();
    await expect(page).toHaveURL(/\/integrations\/email/);
    await page.goBack();
    await page.getByTestId('import-by-hand').click();
    await expect(page.getByTestId('title-input')).toHaveValue('Wolf Parade');
  });

  test('chat fills the form and never saves', async ({ page }) => {
    const { calls, errors } = await setup(page);

    await openChat(page);
    await page.getByTestId('add-chat-input').fill('wolf parade at the castro in two months');
    await page.getByTestId('add-chat-send').click();

    await expect(page.getByTestId('add-chat-thread')).toBeVisible();
    await expect(page.getByText(`Filled in the form: Wolf Parade · Castro Theatre · ${FUTURE}.`, { exact: false })).toBeVisible();
    await expect(page.getByTestId('chat-tm-match')).toBeVisible();
    await expect(page.locator('input[value="Wolf Parade"]').first()).toHaveCount(1);
    await expect(dateInput(page)).toHaveValue(formatDateMedium(FUTURE));
    await expect(quickSave(page)).toHaveText('Save watch');
    await page.screenshot({ path: join(OUT_DIR, 'add-chat-expanded.png') });

    await page.getByTestId('chat-tm-match').click();
    await expect(page.getByText(/from Ticketmaster\. Check the rest, then save\./)).toBeVisible();

    await page.getByTestId('add-chat-close').click();
    await expect(page.getByTestId('add-chat-thread')).toHaveCount(0);
    await page.screenshot({ path: join(OUT_DIR, 'add-after-tm-pick.png') });

    expect(calls).not.toContain('shows.create');
    expect(errors).toEqual([]);
  });

  test('lineup row actions live in the More sheet', async ({ page }) => {
    const { errors } = await setup(page);

    await openChat(page);
    await page.getByTestId('add-chat-input').fill('wolf parade at the castro in two months');
    await page.getByTestId('add-chat-send').click();
    await page.getByTestId('chat-tm-match').click();
    await page.getByTestId('add-chat-close').click();

    await openTicketStep(page);
    await openMore(page);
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
    await fillEssentials(page);
    await openTicketStep(page);
    await openMore(page);
    await page.getByTestId('extract-lineup-from-poster').click();
    const pickPoster = page.getByRole('button', { name: 'Pick a poster image' });
    await expect(pickPoster).toBeVisible();
    // react-native-web only acts on Escape once the modal has role=dialog.
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(pickPoster).toHaveCount(0);

    await page.getByTestId('add-back').click();
    await page.getByRole('radio', { name: 'Theatre', exact: true }).first().click();
    await openTicketStep(page);
    await openMore(page);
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
    await openChat(page);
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
    await expect(preview).toContainText('Your show');
    await expect(preview).toContainText('No date selected');

    await page.getByTestId('title-input').fill('Wolf Parade');
    await dateInput(page).fill(FUTURE);
    await expect(preview).toContainText('Wolf Parade');
    await expect(preview).toContainText('in 60 days');
    await openChat(page);
    await expect(page.getByText('Fill it in by chat')).toBeVisible();
    await page.screenshot({ path: join(OUT_DIR, 'add-tablet.png') });
    expect(errors).toEqual([]);
  });

  test('rotating across 900pt keeps the chat thread and the form', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const { errors } = await setup(page);
    await openChat(page);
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
    await openChat(page);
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
    await openTicketStep(page);
    await saveButton(page).click();

    await expect(page.getByTestId('add-saved-confirmation')).toBeVisible();
    await expect(page.getByText('Wolf Parade at the Castro is in the books.')).toBeVisible();
    await expect(page.getByTestId('title-input')).toHaveValue('');
    await expect(quickSave(page)).toHaveText('Save watch');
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
    await expect(page.getByTestId('time-input')).toHaveValue('7:30 PM');
    await openTicketStep(page);
    // A pass is a ticket.
    await expect(page.getByTestId('add-have-tickets')).toBeChecked();
    await saveButton(page).click();
    const body = (await sent).postData() ?? '';
    expect(body).toContain('"startTime":"19:30"');
    expect(body).toContain('"serialNumber":"w-1"');
  });

  test('a pass moved to another day keeps a start typed for that day', async ({ page }) => {
    await setup(page);
    const pass = {
      source: 'wallet', walletSerial: 'w-2', walletPassType: 'pass.x', walletDate: FUTURE, walletTime: '19:30',
      headliner: 'Wolf Parade', venueHint: 'Castro Theatre', dateHint: FUTURE, kindHint: 'concert',
    };
    await page.goto(`/add/form?${new URLSearchParams(pass)}`);
    const time = page.getByTestId('time-input');
    await expect(time).toHaveValue('7:30 PM');
    // Looking at the field isn't typing in it.
    await time.focus();
    await dateInput(page).fill(OTHER_DAY);
    await expect(time).toHaveValue('');
    await time.fill('7:30 PM');
    await dateInput(page).focus();
    await expect(time).toHaveValue('7:30 PM');
    const sent = await sentBy(page, () => quickSave(page).click());
    expect(sent).toMatchObject({ date: OTHER_DAY, sourceRefs: { startTime: '19:30' } });
  });

  test('a show saved from elsewhere is confirmed on the second step too', async ({ page }) => {
    await setup(page);
    await fillEssentials(page);
    await openTicketStep(page);
    await page.evaluate(() => {
      window.history.pushState(null, '', '/add?savedShowId=show-elsewhere');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(page.getByTestId('add-saved-confirmation')).toBeVisible();
    await expect(saveButton(page)).toBeVisible();
  });
});
