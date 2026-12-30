import { expect, type Page } from '@playwright/test';

/** The settings page, loaded. */
export async function gotoSettings(page: Page) {
  await page.goto('/preferences');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible({
    timeout: 15_000,
  });
  // The rows below the heading replace a skeleton.
  await expect(page.getByRole('switch', { name: 'Daily email' })).toBeVisible();
}

/** Opens a row that expands in place, such as "Apple Music". */
export async function openSettingsRow(page: Page, label: string) {
  const row = page.getByRole('main').getByRole('button', { name: new RegExp(`^${label}`), expanded: false });
  await row.click();
}
