import { expect, type Page } from '@playwright/test';

/** An Add page whose venue is already filled in, so a test needn't search for one. */
export const ADD_WITH_VENUE = '/add?venueName=QA%20Hall&venueCity=Testville';

/** Chat is closed until asked for. */
export async function openAddChat(page: Page): Promise<void> {
  const toggle = page.getByTestId('add-chat-open');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(page.getByPlaceholder(/Describe your show/i)).toBeVisible();
}

/** The show comes first, and the ticket and note once the essentials are in. */
export async function openTicketsStep(page: Page): Promise<void> {
  await page.getByTestId('add-continue').click();
  await expect(page.getByTestId('add-save')).toBeVisible();
}

/** Lineup, tour, opener and the playbill wait behind one row in the second step. */
export async function openMore(page: Page): Promise<void> {
  const more = page.locator('main .add-more__toggle');
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
}
