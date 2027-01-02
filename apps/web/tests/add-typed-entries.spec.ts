import { test, expect, type Page } from '@playwright/test';
import { openTicketsStep } from './helpers/add';
import { loginAndSeedAsWorker } from './helpers/auth';

/**
 * What the user typed on the Add form is what gets saved: a name typed over a
 * picked artist, and a venue no search knows.
 */

const EVENT = {
  tmEventId: 'ev-typed-1',
  name: 'Big Thief',
  date: '2024-05-02',
  venueName: 'Typed Entries Hall',
  venueCity: 'Oakland',
  venueState: 'CA',
  venueCountry: 'US',
  venueTmId: null,
  venueLat: 37.8,
  venueLng: -122.27,
  kind: 'concert',
  performers: [{ name: 'Big Thief', tmAttractionId: 'tm-typed-1', imageUrl: null }],
};

/** Ticketmaster knows one event, and the venue searches know nothing. */
async function stubSearches(page: Page) {
  const answers: Record<string, unknown> = {
    'enrichment.searchTM': [EVENT],
    'venues.search': [],
    'enrichment.searchPlaces': [],
    'enrichment.geocodeVenue': null,
  };
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procs = url.pathname.slice('/api/trpc/'.length).split(',');
    if (!procs.some((p) => p in answers)) return route.continue();
    const passed = procs.every((p) => p in answers) ? [] : await (await route.fetch()).json();
    const results = procs.map((p, i) =>
      p in answers ? { result: { data: { json: answers[p] } } } : (Array.isArray(passed) ? passed[i] : passed),
    );
    const batched = url.searchParams.get('batch') === '1';
    await route.fulfill({ json: batched ? results : results[0] });
  });
}

async function saveAndOpen(page: Page) {
  await openTicketsStep(page);
  await page.getByTestId('add-save').click();
  await page.waitForURL(/\/shows\/[0-9a-f-]{36}/, { timeout: 20_000 });
}

test.describe('Add page saves what was typed', () => {
  test.beforeEach(async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await stubSearches(page);
    await page.goto('/add');
    await page.waitForLoadState('networkidle');
  });

  test('a name typed over a picked artist replaces it', async ({ page }) => {
    const headliner = page.getByRole('textbox', { name: 'Artist or show', exact: true });
    const pickBigThief = async () => {
      await headliner.fill('Big Thief');
      await page
        .getByTestId('add-headliner-results')
        .getByRole('button', { name: /Typed Entries Hall/ })
        .click();
      await expect(page.locator('#add-date')).toHaveValue('2024-05-02');
    };
    // Artists are matched by Ticketmaster ID first, so an ID left over from the
    // pick saves the wrong artist only once that artist is in the catalog.
    await pickBigThief();
    await saveAndOpen(page);
    await page.goto('/add');
    await page.waitForLoadState('networkidle');
    await pickBigThief();

    // No click on a suggestion: the typed name alone has to be enough.
    await headliner.fill('Zebra Katz');
    await saveAndOpen(page);
    await expect(page.getByRole('heading', { name: 'Zebra Katz' }).first()).toBeVisible();
    await expect(page.getByText('Big Thief')).toHaveCount(0);
  });

  test('a venue nobody knows is added by name and city', async ({ page }) => {
    await page.locator('.add-kind', { hasText: 'Concert' }).first().click();
    await page.getByRole('textbox', { name: 'Artist or show', exact: true }).fill('Zebra Band');
    await page.locator('#add-date').fill('2024-05-02');

    await page.locator('#add-venue').fill("Joe's Living Room");
    await page.getByTestId('add-venue-use-typed').click();
    // The city is still missing, so there is nothing to save yet.
    await page.getByTestId('add-continue').click();
    await expect(page.getByRole('status').filter({ hasText: 'Still needed: venue city' })).toBeVisible();
    await page.getByRole('textbox', { name: /city/i }).fill('Oakland');
    await saveAndOpen(page);
    await expect(page.getByText("Joe's Living Room").first()).toBeVisible();
  });
});
