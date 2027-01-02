import { expect, type Page } from '@playwright/test';

/** Chat is closed until asked for. */
export async function openChat(page: Page): Promise<void> {
  await page.getByTestId('add-chat-open').click();
  await expect(page.getByTestId('add-chat-input')).toBeVisible();
}

/** The ticket and note come after the show. */
export async function openTicketStep(page: Page): Promise<void> {
  await page.getByTestId('add-continue').click();
  await expect(page.getByTestId('save-show')).toBeVisible();
}

/** Lineup, cast and tour wait behind one row in the second step. */
export async function openMore(page: Page): Promise<void> {
  const row = page.getByTestId('more-details').getByRole('button').first();
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  await expect(page.getByTestId('lineup-editor-add')).toBeVisible();
}

/** From an empty form to the second step's lineup. */
export async function openLineup(page: Page): Promise<void> {
  await page.getByTestId('title-input').fill('Wolf Parade');
  await page.getByTestId('venue-typeahead-input').fill('Castro Theatre');
  await page.getByTestId('date-input').fill('2024-02-07');
  await openTicketStep(page);
  await openMore(page);
}
