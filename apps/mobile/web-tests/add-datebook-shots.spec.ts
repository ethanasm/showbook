import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openChat, openMore, openTicketStep } from './add-helpers';
import { daysFromToday } from './fixture-dates';

// Datebook Add (Task 4.6): screenshots of every Add state at a phone,
// an iPad portrait (medium) and an iPad landscape (tablet) window, in
// light and dark. Selects only on testIDs and labels that predate the
// redesign, so the same spec captures "before" and "after".
// Writes PNGs to ADD_SHOTS_DIR (default ./web-tests/.screenshots/add).

const OUT_DIR = process.env.ADD_SHOTS_DIR ?? join(__dirname, '.screenshots', 'add');
const FUTURE = daysFromToday(60);

const SESSION = {
  token: 'add-shots-token',
  user: { id: 'add-user', email: 'add@showbook.dev', name: 'Add Shim', image: null },
};

const PARSED = {
  headliner: 'Wolf Parade',
  venue_hint: 'Castro Theatre',
  date_hint: FUTURE,
  seat_hint: 'Orch, row K',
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
    { name: 'Rich Aucoin', tmAttractionId: 'a2', imageUrl: null },
  ],
};

const VIEWPORTS = [
  { name: '390', width: 390, height: 844 },
  { name: '820', width: 820, height: 1180 },
  { name: '1366', width: 1366, height: 1024 },
] as const;

async function setup(page: Page, path = '/add'): Promise<string[]> {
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
      // Already agreed to AI; ai-consent.spec.ts covers the question.
      if (proc === 'preferences.get') {
        return { result: { data: { json: { preferences: { acceptedAiAt: '2026-12-30T00:00:00.000Z' }, regions: [] } } } };
      }
      if (proc === 'enrichment.parseChat') return { result: { data: { json: PARSED } } };
      if (proc === 'enrichment.searchTM') return { result: { data: { json: [TM_MATCH] } } };
      if (proc === 'shows.create') return { result: { data: { json: { id: 'show-new' } } } };
      if (proc === 'enrichment.summarizeShowSaved') {
        return {
          result: { data: { json: { message: 'Wolf Parade at the Castro is in the books.' } } },
        };
      }
      if (
        proc === 'venues.search' ||
        proc === 'enrichment.searchPlaces' ||
        proc === 'performers.search' ||
        proc === 'performers.searchExternal'
      ) {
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
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  return errors;
}

async function fillByChat(page: Page): Promise<void> {
  await openChat(page);
  await page.getByTestId('add-chat-input').fill('wolf parade at the castro, orch row K');
  await page.getByTestId('add-chat-send').click();
  await expect(page.getByTestId('chat-tm-match')).toBeVisible();
}

for (const scheme of ['light', 'dark'] as const) {
  for (const vp of VIEWPORTS) {
    test.describe(`Add shots ${vp.name} ${scheme}`, () => {
      test.use({ viewport: { width: vp.width, height: vp.height }, colorScheme: scheme });
      test.beforeAll(() => mkdirSync(OUT_DIR, { recursive: true }));
      const shot = (page: Page, name: string) =>
        page.screenshot({ path: join(OUT_DIR, `${vp.name}-${scheme}-${name}.png`) });

      test('states', async ({ page }) => {
        const errors = await setup(page);
        await expect(page.getByTestId('add-continue')).toBeVisible({ timeout: 15_000 });
        await shot(page, '01-empty');

        await fillByChat(page);
        await shot(page, '02-chat-matches');
        await page.getByTestId('chat-tm-match').click();
        await page.getByTestId('add-chat-close').click();
        await shot(page, '03-filled-upcoming');

        await page.getByRole('radio', { name: 'Festival', exact: true }).first().click();
        await shot(page, '04-festival');
        await page.getByRole('radio', { name: 'Theatre', exact: true }).first().click();
        await shot(page, '05-theatre');
        await page.getByRole('radio', { name: 'Comedy', exact: true }).first().click();
        await shot(page, '06-comedy');

        await openTicketStep(page);
        await shot(page, '06-ticket');
        await page.getByTestId('save-show').click();
        await expect(page.getByTestId('add-saved-confirmation')).toBeVisible();
        await shot(page, '07-saved');
        expect(errors).toEqual([]);
      });

      test('sheets and poster flow', async ({ page }) => {
        const errors = await setup(page);
        await expect(page.getByTestId('add-continue')).toBeVisible({ timeout: 15_000 });
        await page.getByTestId('title-input').fill('Wolf Parade');
        await page.getByTestId('venue-typeahead-input').fill('Castro Theatre');
        await page.getByTestId('date-input').fill(FUTURE);
        await page.getByRole('radio', { name: 'Festival', exact: true }).first().click();
        await openTicketStep(page);
        await openMore(page);
        await page.getByTestId('extract-lineup-from-poster').click();
        await page.waitForTimeout(500);
        await shot(page, '08-poster-howto-sheet');
        await page.keyboard.press('Escape');
        await page.getByTestId('add-back').click();
        await page.getByRole('radio', { name: 'Theatre', exact: true }).first().click();
        await openTicketStep(page);
        await openMore(page);
        await page.getByTestId('extract-cast-from-playbill').click();
        await page.waitForTimeout(500);
        await shot(page, '10-playbill-sheet');
        await page.keyboard.press('Escape');
        await page.getByTestId('add-back').click();
        await page.getByRole('radio', { name: 'Concert', exact: true }).first().click();
        await openTicketStep(page);
        await openMore(page);
        await page.getByTestId('lineup-editor-add').click();
        await page.getByRole('button', { name: 'More actions for this artist' }).click();
        await page.waitForTimeout(500);
        await shot(page, '11-lineup-sheet');
        await page.keyboard.press('Escape');
        await page.goto('/add/festival-poster');
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(500);
        await shot(page, '09-festival-poster');
        expect(errors).toEqual([]);
      });
    });
  }
}
