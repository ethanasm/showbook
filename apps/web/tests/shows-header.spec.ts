import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker, seedForWorker } from './helpers/auth';
import { gotoSettled } from './helpers/streaming';
import { gotoSettings, openSettingsRow } from './helpers/settings';

// The Shows header after the 2026-12 declutter: one Import menu, a Sort
// select instead of seven sortable column headers, and Delete all moved
// to Settings behind a typed confirmation.

test.describe('Shows header', () => {
  test.describe.configure({ mode: 'serial' });

  test('Import is one menu with Gmail and setlist.fm', async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await gotoSettled(page, '/shows?view=past');
    await expect(page.locator('.show-row').first()).toBeVisible({ timeout: 15_000 });

    await expect(page.getByRole('button', { name: /Delete all/i })).toHaveCount(0);
    await expect(page.getByRole('columnheader')).toHaveCount(0);

    // Desktop dropdown and the phone bottom sheet share the menu semantics.
    const trigger = page.locator('[data-testid="import-trigger"], [data-testid="mobile-import-trigger"]');
    await trigger.click();
    const menu = page.getByRole('menu', { name: 'Import shows' });
    await expect(menu.getByRole('menuitem')).toHaveCount(2);
    await expect(menu.getByRole('menuitem', { name: /Gmail/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /setlist\.fm/ })).toBeVisible();
    // Email forwarding is a third entry only on a server with an inbound
    // mail domain (INBOUND_EMAIL_DOMAIN). The e2e server has none, and the
    // entry must not show there: the Settings row it links to is hidden.
    await expect(page.getByTestId('import-email')).toHaveCount(0);

    // Keyboard: focus starts on the first item, arrows move, Escape closes
    // and hands focus back to the trigger.
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: /setlist\.fm/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('Sort select reorders the list', async ({ page }) => {
    await loginAndSeedAsWorker(page);
    await gotoSettled(page, '/shows?view=past');
    const sort = page.getByTestId('shows-sort');
    await expect(sort).toHaveValue('date:desc', { timeout: 15_000 });

    await sort.selectOption('headliner:asc');
    const names = await page.locator('.show-row__headliner').allTextContents();
    expect(names.length).toBeGreaterThan(1);
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    expect(names).toEqual(sorted);
  });

  test('Delete all shows lives in Settings behind a typed confirm', async ({ page }) => {
    // Put the worker's fixtures back even if an assertion below fails.
    try {
      await deleteAllFlow(page);
    } finally {
      await seedForWorker(page);
    }
  });
});

async function deleteAllFlow(page: Page) {
  await loginAndSeedAsWorker(page);
  await gotoSettings(page);
  await openSettingsRow(page, 'Delete shows or account');
  await page.getByTestId('delete-all-shows').click();

  const confirm = page.getByRole('button', { name: 'Delete forever' });
  await expect(confirm).toBeDisabled();
  await page.locator('#delete-all-shows-confirm').fill('DELETE');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 });

  await gotoSettled(page, '/shows?view=past');
  await expect(page.getByText('Your history starts here')).toBeVisible({ timeout: 15_000 });
}
