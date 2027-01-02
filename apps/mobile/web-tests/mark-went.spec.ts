import { test, expect, type Page } from '@playwright/test';
import { ARTIST_ID, mockCatalogTrpc, seedSession, userShow } from './catalog-fixtures';
import { daysFromToday } from './fixture-dates';
import { UPCOMING_ID, UPCOMING_SHOW, stubShowDetail } from './show-detail-fixtures';

// "I went" on the evening of the show: marks it once, offers a way back, and
// drops the change when the server refuses it.

async function openOnTheNight(page: Page, answer: (state: string) => { status: number; body: unknown }) {
  const sent: string[] = [];
  await page.clock.setFixedTime(new Date(`${UPCOMING_SHOW.date}T21:00:00`));
  await stubShowDetail(page);
  await page.route('**/api/trpc/shows.updateState**', async (route) => {
    const body = route.request().postData() ?? '';
    const state = /"newState":"(\w+)"/.exec(body)![1]!;
    sent.push(state);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const { status, body: json } = answer(state);
    const batch = new URL(route.request().url()).searchParams.get('batch') === '1';
    await route.fulfill({ status, json: batch ? [json] : json });
  });
  await page.goto(`/show/${UPCOMING_ID}`);
  await openOptions(page);
  return sent;
}

/** "I went" is in the show's options. */
async function openOptions(page: Page) {
  await page.getByTestId('show-detail-more').click({ timeout: 15_000 });
  await expect(page.getByTestId('action-mark-went')).toBeVisible();
}

test('marks the show once and Undo takes it back', async ({ page }) => {
  const sent = await openOnTheNight(page, () => ({ status: 200, body: { result: { data: { json: {} } } } }));
  await page.getByTestId('action-mark-went').evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(page.getByText('Marked as Attended')).toBeVisible();
  expect(sent).toEqual(['past']);
  // Still there after the usual few seconds.
  await page.waitForTimeout(6_000);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Back to Have tickets')).toBeVisible();
  expect(sent).toEqual(['past', 'ticketed']);
});

test('a refusal is shown, with no Undo and nothing left to sync', async ({ page }) => {
  const message = 'That show has not happened yet.';
  await openOnTheNight(page, () => ({
    status: 400,
    body: { error: { json: { message, code: -32600, data: { code: 'BAD_REQUEST', httpStatus: 400 } } } },
  }));
  await page.getByTestId('action-mark-went').click();
  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await openOptions(page);
});

test('offline it is kept for later, and Undo still works', async ({ page }) => {
  await page.clock.setFixedTime(new Date(`${UPCOMING_SHOW.date}T21:00:00`));
  await stubShowDetail(page);
  await page.route('**/api/trpc/shows.updateState**', (route) => route.abort());
  await page.goto(`/show/${UPCOMING_ID}`);
  await openOptions(page);
  await page.getByTestId('action-mark-went').click();
  await expect(page.getByText(/^Marked as Attended\. .*back online/)).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(/^Back to Have tickets\. .*back online/)).toBeVisible();
  await openOptions(page);
});

test('from an artist page the rows follow, and each show keeps its own Undo', async ({ page }) => {
  await seedSession(page);
  const rows = ['401', '402'].map((n, i) =>
    userShow(`00000000-0000-4000-8000-000000000${n}`, daysFromToday(0), 'ticketed', `Tonight ${i + 1}`),
  ) as { id: string; state: string }[];
  await mockCatalogTrpc(page, { shows: rows });
  await page.goto(`/artists/${ARTIST_ID}`);
  await expect(page.getByText(/Have tickets/)).toHaveCount(2, { timeout: 15_000 });
  for (const name of ['Tonight 1', 'Tonight 2']) {
    await page.getByRole('button', { name: `More actions for ${name}` }).click();
    await page.getByTestId('action-mark-went').click();
    await expect(page.getByTestId('action-mark-went')).toHaveCount(0);
  }
  await expect(page.getByText(/^Have tickets/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect(page.getByText('Back to Have tickets')).toBeVisible();
  await expect.poll(() => rows.map((r) => r.state)).toEqual(['ticketed', 'past']);
});

test('the row stays Attended while the save is on its way', async ({ page }) => {
  await seedSession(page);
  const row = userShow('00000000-0000-4000-8000-000000000401', daysFromToday(0), 'ticketed', 'Tonight') as {
    id: string;
    state: string;
  };
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await mockCatalogTrpc(page, { shows: [row], beforeUpdate: () => held });
  let reads = 0;
  page.on('request', (r) => {
    if (r.url().includes('performers.userShows')) reads += 1;
  });
  await page.goto(`/artists/${ARTIST_ID}`);
  await page.getByRole('button', { name: 'More actions for Tonight' }).click();
  await expect(page.getByTestId('action-mark-went')).toBeVisible();
  // The app reads every page into its cache after launch; let that finish.
  await page.waitForTimeout(2_500);
  const before = reads;
  await page.getByTestId('action-mark-went').click();
  await expect(page.getByText(/^Have tickets/)).toHaveCount(0);
  // Long enough for a refetch with the old row to land.
  await page.waitForTimeout(1_000);
  expect(reads).toBe(before);
  await expect(page.getByText(/^Have tickets/)).toHaveCount(0);
  release();
  await expect(page.getByText('Marked as Attended')).toBeVisible();
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(page.getByText(/^Have tickets/)).toHaveCount(0);
});
