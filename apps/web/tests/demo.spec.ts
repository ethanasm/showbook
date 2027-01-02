import { test, expect } from '@playwright/test';

// The shared read-only demo account (packages/api/src/demo.ts). The e2e
// server runs with SHOWBOOK_DEMO_ENABLED=1.
test('demo: open it, look around, get refused on a write, leave', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await page.waitForURL('**/home');
  const banner = page.getByRole('complementary', { name: 'Demo' });
  await expect(banner).toContainText("Changes won't be saved");
  await expect(page.getByTestId('home-dashboard').getByRole('heading', { name: 'Recently' })).toBeVisible();

  // A past show stays past, so this doesn't depend on today's date.
  await page.goto('/shows?view=past');
  await expect(page.getByText('Phoebe Bridgers').first()).toBeVisible();

  // Add works up to the save: the chat's lookup isn't refused as a write.
  await page.goto('/add');
  await page.getByTestId('add-chat-open').click();
  const parsed = page.waitForResponse('**/api/trpc/enrichment.parseChat*');
  await page.getByPlaceholder(/describe your show/i).fill('Phoebe Bridgers at The Fillmore');
  await page.getByRole('button', { name: 'Send' }).click();
  // Each visitor is asked, and the answer isn't saved on the shared account.
  await page.getByRole('dialog').getByRole('button', { name: 'Yes, use AI' }).click();
  expect(await (await parsed).text()).not.toContain('demoReadOnly":true');

  await page.goto('/venues');
  await page.getByRole('link', { name: /The Fillmore/ }).first().click();
  await page.getByRole('button', { name: /follow/i }).first().click();
  await expect(page.getByText("This is the demo, so changes aren't saved.", { exact: false })).toBeVisible();

  await banner.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await page.goto('/home');
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);
});
