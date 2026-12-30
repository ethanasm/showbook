import { test, expect } from '@playwright/test';
import { seedSession, stubTrpc } from './signin-states-helpers';

// Both app stores require account deletion inside the app.

test('deletes the account after typing DELETE, then signs out', async ({ page }) => {
  await seedSession(page, { firstRunComplete: true });
  await stubTrpc(page, { stubs: { 'account.delete': { deleted: true } } });
  const bodies: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('account.delete')) bodies.push(r.postData() ?? '');
  });
  await page.goto('/me');
  await page.getByTestId('me-delete').click();
  await page.getByTestId('delete-choose-account').click();
  const confirm = page.getByTestId('delete-confirm');
  await expect(confirm).toBeDisabled();
  await page.getByTestId('delete-input').fill('delete me');
  await expect(confirm).toBeDisabled();
  await page.getByTestId('delete-input').fill('delete');
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath('sheet.png') });
  await confirm.click();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toContain('DELETE');
  expect(await page.evaluate(() => localStorage.getItem('secureStore::showbook.auth.token'))).toBeNull();
});

test('stays signed in when the server refuses', async ({ page }) => {
  await seedSession(page, { firstRunComplete: true });
  await stubTrpc(page, { errors: ['account.delete'] });
  await page.goto('/me');
  await page.getByTestId('me-delete').click();
  await page.getByTestId('delete-choose-account').click();
  await page.getByTestId('delete-input').fill('DELETE');
  await page.getByTestId('delete-confirm').click();
  await expect(page.getByTestId('delete-confirm')).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem('secureStore::showbook.auth.token'))).not.toBeNull();
});

test('deletes only the shows, and stays signed in', async ({ page }) => {
  await seedSession(page, { firstRunComplete: true });
  await stubTrpc(page, { stubs: { 'shows.deleteAll': { deleted: 3 } } });
  const calls: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') calls.push(r.url());
  });
  await page.goto('/me');
  await page.getByTestId('me-delete').click();
  await page.getByTestId('delete-choose-shows').click();
  await expect(page.getByText(/everything you follow stay/)).toBeVisible();
  await page.getByTestId('delete-input').fill('DELETE');
  await page.getByTestId('delete-confirm').click();
  await expect(page.getByText('All shows deleted')).toBeVisible();
  expect(calls.filter((u) => u.includes('shows.deleteAll'))).toHaveLength(1);
  expect(calls.filter((u) => u.includes('account.delete'))).toHaveLength(0);
  await expect(page.getByTestId('me-profile')).toBeVisible();
});
