import { test, expect, type Page } from '@playwright/test';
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
  await expect(page.getByTestId('action-mark-went')).toBeVisible({ timeout: 15_000 });
  return sent;
}

test('marks the show once and Undo takes it back', async ({ page }) => {
  const sent = await openOnTheNight(page, () => ({ status: 200, body: { result: { data: { json: {} } } } }));
  await page.getByTestId('action-mark-went').evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(page.getByText('Marked as Went')).toBeVisible();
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
  await expect(page.getByTestId('action-mark-went')).toBeVisible();
});
