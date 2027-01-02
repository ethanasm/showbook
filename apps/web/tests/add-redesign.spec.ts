import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';
import { ADD_WITH_VENUE, openAddChat, openMore, openTicketsStep } from './helpers/add';

async function loginAsTestUser(page: Page) {
  await loginAndSeedAsWorker(page);
}

/** Answer one AI procedure with a fixed result so tests don't need Groq. */
async function stubAi(page: Page, procedure: string, answer: Record<string, unknown>) {
  await page.route('**/api/trpc/**', async (route) => {
    const procs = new URL(route.request().url()).pathname
      .slice('/api/trpc/'.length)
      .split(',');
    if (procs.length === 1 && procs[0] === procedure) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ result: { data: { json: answer, meta: { values: {} } } } }]),
      });
      return;
    }
    await route.continue();
  });
}

const stubParseChat = (page: Page, parsed: Record<string, unknown>) =>
  stubAi(page, 'enrichment.parseChat', parsed);

/** The browser's local calendar day as YYYY-MM-DD. */
async function browserToday(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
}

async function keepTypedHeadliner(page: Page, name: string) {
  await page.locator('input[placeholder*="artist"], input[placeholder*="Search for an artist"]').first().fill(name);
  const useOption = page.locator(`text=Use "${name}"`).first();
  if (await useOption.isVisible({ timeout: 2000 }).catch(() => false)) await useOption.click();
}

test.describe('Add Show redesign', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsTestUser(page);
    await page.goto('/add');
    await page.waitForLoadState('networkidle');
  });

  test('the form leads; import and chat stay closed until asked for', async ({ page }) => {
    const importBtn = page.getByTestId('add-import-toggle');
    await expect(importBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('button', { name: /Ticketmaster URL/ })).toHaveCount(0);
    await expect(page.getByPlaceholder(/Describe your show/i)).toBeHidden();

    // What is typed survives opening and closing both.
    await keepTypedHeadliner(page, 'Draft Band');
    await importBtn.click();
    await expect(page.getByRole('button', { name: /Gmail receipts/ })).toBeVisible();
    await expect(page.getByText(/Access is read-only/)).toBeVisible();
    await importBtn.click();
    await expect(page.getByRole('button', { name: /Gmail receipts/ })).toHaveCount(0);

    await openAddChat(page);
    await expect(page.getByPlaceholder(/Describe your show/i)).toBeFocused();
    await page.getByPlaceholder(/Describe your show/i).fill('half a thought');
    await page.getByTestId('add-chat-close').click();
    await expect(page.getByTestId('add-chat-open')).toBeFocused();
    await expect(page.getByPlaceholder(/Describe your show/i)).toBeHidden();
    await openAddChat(page);
    await expect(page.getByPlaceholder(/Describe your show/i)).toHaveValue('half a thought');
    await expect(page.locator('#add-headliner')).toHaveValue('Draft Band');
  });

  /** A concert with everything but its date. */
  async function startConcert(page: Page, name = 'Step Band') {
    await page.goto(ADD_WITH_VENUE);
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Concert', exact: true }).click();
    await keepTypedHeadliner(page, name);
  }

  test('a past date goes to the Logbook', async ({ page }) => {
    await startConcert(page);
    await page.locator('#add-date').fill('2020-01-15');
    await expect(page.getByTestId('add-timing-status')).toContainText('Logbook');
    await openTicketsStep(page);
    await expect(page.getByTestId('add-have-tickets')).toHaveCount(0);
    await expect(page.getByTestId('add-save')).toHaveText(/add to logbook/i);
  });

  test('an upcoming date asks about tickets, and no is the answer until told otherwise', async ({ page }) => {
    await startConcert(page);
    await page.locator('#add-date').fill('2035-06-15');
    await openTicketsStep(page);

    const have = page.getByTestId('add-have-tickets');
    await expect(have).not.toBeChecked();
    await expect(page.locator('#add-seat')).toHaveCount(0);
    await expect(page.getByTestId('add-save')).toHaveText('Save watch');
    await expect(page.getByTestId('live-preview-compact')).toContainText('Watching');

    await have.check();
    await page.locator('#add-seat').fill('GA');
    await expect(page.getByTestId('add-save')).toHaveText('Save ticket');
    await expect(page.getByTestId('live-preview-compact')).toContainText('Have tickets');
  });

  test('a bad ticket count or price goes away with the ticket', async ({ page }) => {
    const name = `Unticked Band ${Date.now()}`;
    await startConcert(page, name);
    await page.locator('#add-date').fill('2035-06-15');
    await openTicketsStep(page);
    await page.getByTestId('add-have-tickets').check();
    await page.locator('#add-ticket-count').fill('0');
    await page.locator('#add-price').fill('-5');
    await expect(page.getByTestId('add-ticket-count-error')).toBeVisible();
    await expect(page.getByTestId('add-save')).toBeDisabled();

    await page.getByTestId('add-have-tickets').uncheck();
    await page.getByTestId('add-save').click();
    await expect(page.getByText('Show added')).toBeVisible({ timeout: 15000 });
  });

  test('the browser’s Back goes from the ticket to the show, with everything still there', async ({ page }) => {
    await startConcert(page, 'Back Band');
    await page.locator('#add-date').fill('2035-06-15');
    await openTicketsStep(page);
    await page.locator('#add-notes').fill('Row by the exit');

    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Add a show' })).toBeVisible();
    await expect(page.locator('#add-headliner')).toHaveValue('Back Band');
    await openTicketsStep(page);
    await expect(page.locator('#add-notes')).toHaveValue('Row by the exit');

    // The page's own Back leaves no second copy of the step behind it.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.locator('#add-headliner')).toHaveValue('Back Band');
    await page.goForward();
    await expect(page.locator('#add-notes')).toHaveValue('Row by the exit');
  });

  test('a name typed before the kind moves to the field that kind shows', async ({ page }) => {
    await page.goto(ADD_WITH_VENUE);
    await page.waitForLoadState('networkidle');
    await page.locator('#add-headliner').fill('Hamilton');
    await page.getByRole('button', { name: 'Theatre', exact: true }).click();
    await expect(page.locator('#add-production')).toHaveValue('Hamilton');
    await page.getByTestId('add-date-later').check();
    await openTicketsStep(page);
    await openMore(page);
    await expect(page.locator('#add-headliner')).toHaveValue('');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Comedy', exact: true }).click();
    await expect(page.locator('#add-headliner')).toHaveValue('Hamilton');
  });

  test('a festival can be watched before its dates are known, and corrected later', async ({ page }) => {
    const name = `Undated Fest ${Date.now()}`;
    await page.goto(ADD_WITH_VENUE);
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Festival', exact: true }).click();
    await page.locator('#add-production').fill(name);
    await page.locator('#add-end-date').fill('2035-08-15');
    await page.getByTestId('add-date-later').check();
    await expect(page.locator('#add-end-date')).toBeDisabled();
    await expect(page.locator('#add-end-date')).toHaveValue('');
    await page.getByTestId('add-quick-save').click();
    await page.waitForURL(/\/shows\/[0-9a-f-]{36}/, { timeout: 15000 });

    await page.goto(`/add?editId=${page.url().split('/').pop()!.split('?')[0]}`);
    await expect(page.locator('#add-production')).toHaveValue(name);
    await expect(page.locator('#add-ticket-count')).toHaveCount(0);
    await page.locator('#add-production').fill(`${name} fixed`);
    await page.getByTestId('add-save').click();
    await page.waitForURL(/\/shows\/[0-9a-f-]{36}/, { timeout: 15000 });
    await expect(page.getByRole('heading', { name: `${name} fixed` }).first()).toBeVisible();
  });

  test('a PDF ticket fills in its time, and drops one typed for another night', async ({ page }) => {
    const ticket = {
      headliner: 'PDF Band', production_name: null, venue_name: 'QA Hall', venue_city: 'Testville', venue_state: null,
      date: '2035-06-15', time: '19:30', seat: 'B 4', price: null, ticket_count: 1, kind_hint: 'concert', confidence: 'high',
    };
    const upload = async () => {
      await page.getByTestId('add-import-toggle').click();
      await page.locator('#add-import input[type="file"]').setInputFiles({
        name: 'ticket.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4'),
      });
      await expect(page.getByText(/Filled in from your PDF ticket/)).toBeVisible();
    };
    await stubAi(page, 'enrichment.extractFromPdf', ticket);
    await upload();
    await expect(page.locator('#add-time')).toHaveValue('19:30');
    await expect(page.getByTestId('live-preview-compact')).toContainText('Have tickets');

    await page.unrouteAll();
    await stubAi(page, 'enrichment.extractFromPdf', { ...ticket, date: '2035-07-01', time: null });
    await upload();
    await expect(page.locator('#add-date')).toHaveValue('2035-07-01');
    await expect(page.locator('#add-time')).toHaveValue('');
  });

  for (const size of [
    { width: 390, height: 844 },
    { width: 820, height: 1180 },
    { width: 1440, height: 960 },
  ]) {
    test(`two steps at ${size.width}px: the show, then tickets and notes`, async ({ page }) => {
      await page.setViewportSize(size);
      const next = page.getByTestId('add-continue');
      await expect(page.getByTestId('add-save')).toBeHidden();
      await expect(page.getByTestId('add-quick-save')).toBeInViewport({ ratio: 1 });
      await expect(next).toBeInViewport({ ratio: 1 });

      // Nothing typed: it says what is missing and goes to the first of it.
      await next.click();
      await expect(page.getByRole('status').filter({ hasText: 'Still needed: kind, artist, venue, date' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Concert', exact: true })).toBeFocused();

      await startConcert(page, 'Two Step Band');
      await next.click();
      await expect(page.locator('#add-date')).toBeFocused();
      await page.locator('#add-date').fill('2035-06-15');
      await next.click();

      await expect(page.getByRole('heading', { name: 'Ticket details' })).toBeFocused();
      await expect(page.locator('#add-headliner')).toBeHidden();
      await expect(page.getByTestId('live-preview-compact')).toContainText('Two Step Band');
      await page.getByTestId('add-have-tickets').check();
      await page.locator('#add-seat').fill('GA');
      await page.locator('#add-notes').fill('Row C');

      // Back and forth keeps both halves.
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await expect(page.locator('#add-headliner')).toHaveValue('Two Step Band');
      await next.click();
      await expect(page.locator('#add-notes')).toHaveValue('Row C');
      await expect(page.locator('#add-seat')).toHaveValue('GA');
    });
  }

  test('a phone saves a watch after the first step', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const name = `Quick Band ${Date.now()}`;
    await startConcert(page, name);
    await page.locator('#add-date').fill('2035-06-15');
    await expect(page.getByTestId('add-quick-save')).toHaveText('Save watch');
    await page.getByTestId('add-quick-save').click();
    await page.waitForURL(/\/shows\/[0-9a-f-]{36}/, { timeout: 20_000 });
    await expect(page.getByText('Watching', { exact: true }).first()).toBeVisible();
  });

  test('a seat typed before saying there is no ticket is not saved', async ({ page }) => {
    await startConcert(page, `No Ticket Band ${Date.now()}`);
    await page.locator('#add-date').fill('2035-06-15');
    await openTicketsStep(page);
    await page.getByTestId('add-have-tickets').check();
    await page.locator('#add-seat').fill('Row Q');
    await page.getByTestId('add-have-tickets').uncheck();
    await page.getByTestId('add-save').click();
    await page.waitForURL(/\/shows\/[0-9a-f-]{36}/, { timeout: 20_000 });
    await expect(page.getByText('Watching', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Row Q')).toHaveCount(0);
  });

  /** Break the next `shows.create`: `answer` says what comes back instead. */
  async function breakNextCreate(page: Page, answer: 'refused' | 'lost') {
    let left = 1;
    await page.route('**/api/trpc/shows.create**', async (route) => {
      if (left-- <= 0) return route.fallback();
      if (answer === 'lost') {
        await route.fetch();
        return route.abort('connectionreset');
      }
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify([{ error: { json: { message: 'no', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 } } } }]),
      });
    });
  }

  test('a refused save keeps what was typed', async ({ page }) => {
    await startConcert(page, `Refused Band ${Date.now()}`);
    await page.locator('#add-date').fill('2035-06-15');
    await openTicketsStep(page);
    await page.locator('#add-notes').fill('Meet Zoe inside');
    await breakNextCreate(page, 'refused');
    await page.getByTestId('add-save').click();
    await expect(page.getByText('Failed to save show. Please try again.')).toBeVisible();
    await expect(page.getByText('Save unconfirmed')).toHaveCount(0);
    await expect(page.locator('#add-notes')).toHaveValue('Meet Zoe inside');
    await page.getByTestId('add-save').click();
    await page.waitForURL(/\/shows\/[0-9a-f-]{36}/, { timeout: 20_000 });
  });

  test('a save with no answer says so, and a retry keeps what was typed since', async ({ page }) => {
    const name = `Unsure Band ${Date.now()}`;
    await startConcert(page, name);
    await page.locator('#add-date').fill('2035-06-15');
    await openTicketsStep(page);
    await page.locator('#add-notes').fill('First note');
    await breakNextCreate(page, 'lost');
    await page.getByTestId('add-save').click();
    await expect(page.getByText('Save unconfirmed')).toBeVisible();
    await expect(page.getByTestId('add-save')).toHaveText('Check and retry');

    // The first version was saved. These are typed after it.
    await page.locator('#add-notes').fill('Second note');
    await page.getByTestId('add-have-tickets').check();
    await page.locator('#add-seat').fill('Row Z');
    await page.getByTestId('add-save').click();
    await page.waitForURL(/\/shows\/[0-9a-f-]{36}/, { timeout: 20_000 });
    await expect(page.getByText('Row Z').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Notes' }).click();
    await expect(page.getByRole('textbox', { name: 'Show notes' })).toHaveValue('Second note');

    await page.goto('/shows?view=upcoming');
    await expect(page.locator('main').getByText(name)).toHaveCount(1);
  });

  test('a run can be saved before picking a night', async ({ page }) => {
    await page.goto(ADD_WITH_VENUE);
    await page.waitForLoadState('networkidle');
    const later = page.getByTestId('add-date-later');
    await page.getByRole('button', { name: 'Theatre', exact: true }).click();
    const title = `Undated Play ${Date.now()}`;
    await page.locator('#add-production').fill(title);

    await page.locator('#add-date').fill('2035-06-15');
    await later.check();
    await expect(page.locator('#add-date')).toHaveValue('');
    // A date picked after all ends it.
    await page.locator('#add-date').fill('2035-06-15');
    await expect(later).not.toBeChecked();
    await later.check();

    await openTicketsStep(page);
    await expect(page.getByTestId('add-have-tickets')).toHaveCount(0);
    const save = page.getByTestId('add-save');
    await expect(save).toHaveText('Save watch');
    await save.click();
    await page.waitForURL(/\/shows\/[0-9a-f-]{36}/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: title }).first()).toBeVisible();

    await page.goto('/shows?view=upcoming');
    await expect(page.getByText(title).first()).toBeVisible();
  });

  for (const width of [1440, 1024]) {
  test(`chat sits beside the form at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    // The ticket has the column to itself until chat is asked for.
    await expect(page.getByTestId('live-preview-compact')).toBeVisible();
    await expect(page.getByPlaceholder(/Describe your show/i)).toBeHidden();
    await openAddChat(page);
    const composer = page.getByPlaceholder(/Describe your show/i);
    await expect(composer).toBeVisible();
    await expect(page.getByTestId('add-chat-thread')).toBeVisible();
    await expect(page.getByTestId('live-preview-compact')).toBeVisible();
    // No Chat/Form tabs any more.
    await expect(page.getByTestId('add-mode-chat')).toHaveCount(0);
    // The chat card sits to the right of the form, not docked under it.
    const formBox = await page.locator('form.add-form').boundingBox();
    const chatBox = await page.locator('.add-assist').boundingBox();
    expect(chatBox!.x).toBeGreaterThanOrEqual(formBox!.x + formBox!.width);
  });
  }

  for (const size of [
    { width: 820, height: 1180 },
    { width: 375, height: 812 },
  ]) {
    test(`chat docks at the bottom at ${size.width}px and closes`, async ({ page }) => {
      await page.setViewportSize(size);
      await openAddChat(page);
      const composer = page.getByPlaceholder(/Describe your show/i);
      await expect(composer).toBeInViewport();
      await expect(page.getByTestId('add-chat-thread')).toBeVisible();

      // The dock must not hide the button under the form once it is
      // scrolled to the end.
      const next = page.getByTestId('add-continue');
      await next.scrollIntoViewIfNeeded();
      const nextBox = await next.boundingBox();
      const barBox = await page.locator('.add-assist').boundingBox();
      expect(nextBox!.y + nextBox!.height).toBeLessThanOrEqual(barBox!.y + 1);

      await page.getByTestId('add-chat-close').click();
      await expect(composer).toBeHidden();
    });
  }

  test('chat fills the form instead of saving on its own', async ({ page }) => {
    // A past date keeps the Ticketmaster lookup out of it.
    await stubParseChat(page, {
      headliner: 'Wolf Parade',
      venue_hint: 'The Castro Theatre',
      date_hint: '2024-02-07',
      seat_hint: 'GA',
      kind_hint: 'concert',
    });
    await page.setViewportSize({ width: 1440, height: 900 });

    await openAddChat(page);
    await page.getByPlaceholder(/Describe your show/i).fill('Saw Wolf Parade at the Castro Feb 7 2024, GA');
    await page.getByRole('button', { name: 'Send' }).click();

    await expect(page.getByText(/Filled in the form: Wolf Parade/)).toBeVisible();
    await expect(page.locator('input[type="date"]').first()).toHaveValue('2024-02-07');
    await expect(page.locator('input[placeholder*="venue"]').first()).toHaveValue('The Castro Theatre');
    await expect(page.getByTestId('add-quick-save')).toHaveText(/add to logbook/i);
    await expect(page.getByText('Confirm & Save')).toHaveCount(0);
  });

  test('a show dated today saves to Upcoming, not the Logbook', async ({ page }) => {
    // Regression: the server read "YYYY-MM-DD" as UTC midnight and
    // compared it with local midnight, so on a server west of UTC
    // tonight's show was filed as past.
    //
    // Pinned to local noon, so the run can't straddle midnight.
    const noon = new Date();
    noon.setHours(12, 0, 0, 0);
    await page.clock.setFixedTime(noon);
    const name = `Tonight Band ${Date.now()}`;
    await page.goto(ADD_WITH_VENUE);
    await page.locator('button', { hasText: 'Concert' }).first().click();
    await keepTypedHeadliner(page, name);
    await page.locator('input[type="date"]').first().fill(await browserToday(page));
    await openTicketsStep(page);
    await page.getByTestId('add-have-tickets').check();
    await page.getByTestId('add-save').click();
    await expect(page.getByText('Show added')).toBeVisible({ timeout: 15000 });

    await page.goto('/upcoming');
    await expect(page.getByText(name).first()).toBeVisible();
    await page.goto('/logbook');
    await expect(page.getByText(name)).toHaveCount(0);
  });

  test('a venue named in chat replaces the picked venue instead of keeping its city', async ({ page }) => {
    await stubParseChat(page, {
      headliner: 'Wolf Parade',
      venue_hint: 'The Castro Theatre',
      date_hint: '2024-02-07',
      seat_hint: null,
      kind_hint: 'concert',
    });
    await page.goto('/add?venueName=QA%20Hall&venueCity=Testville');
    await page.setViewportSize({ width: 1440, height: 900 });
    // Scoped to <main>: a production build can leave the streamed
    // Suspense copy of the page behind in a hidden div.
    const main = page.locator('main');
    await openAddChat(page);
    await main.getByPlaceholder(/Describe your show/i).fill('Wolf Parade at the Castro Feb 7 2024');
    await main.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByText(/Filled in the form: Wolf Parade/)).toBeVisible();

    // "Testville" belonged to QA Hall. The Castro has to be picked
    // before the show can be saved.
    await page.getByTestId('add-quick-save').click();
    await expect(page.getByRole('status').filter({ hasText: 'Still needed: venue' })).toBeVisible();
  });

  for (const size of [
    { width: 820, height: 1180 },
    { width: 390, height: 844 },
  ]) {
    test(`Tab never leaves focus under the chat bar at ${size.width}px`, async ({ page }) => {
      await page.setViewportSize(size);
      await openAddChat(page);
      await page.locator('input[type="date"]').first().fill('2099-02-07');
      await page.locator('.app-shell__content').evaluate((el) => el.scrollTo(0, 0));
      await page.locator('input[placeholder*="artist"], input[placeholder*="Search for an artist"]').first().focus();

      for (let i = 0; i < 12; i++) {
        await page.keyboard.press('Tab');
        const focused = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el.closest('.add-assist') || el.closest('nav')) return null;
          const bar = document.querySelector('.add-assist')!.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          return { bottom: r.bottom, barTop: bar.top, label: el.getAttribute('aria-label') ?? el.tagName };
        });
        if (!focused) break; // reached the chat bar or nav: done with the form
        expect(focused.bottom, `${focused.label} is under the chat bar`).toBeLessThanOrEqual(focused.barTop + 1);
      }
    });
  }

  test('"Other headliners" field is absent from the page', async ({ page }) => {
    // Select festival kind to make sure we check the context where it would appear
    const festivalButton = page.locator('button', { hasText: 'Festival' }).first();
    await festivalButton.click();
    await page.waitForTimeout(300);

    // The field should not exist anywhere
    await expect(page.getByLabel(/other headliners/i)).toHaveCount(0);
    // Also check by text
    await expect(page.locator('text=Other Headliners')).toHaveCount(0);
  });

  for (const width of [375, 800]) {
    test(`no horizontal scrollbar at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(500);

      const hasScrollbar = await page.evaluate(() => {
        return document.documentElement.scrollWidth > document.documentElement.clientWidth;
      });
      expect(hasScrollbar).toBe(false);
    });
  }
});
