import { test, expect } from '@playwright/test';
import { stubTrpc } from './signin-states-helpers';

// "Try the demo" on the sign-in screen: shown only when the server offers it,
// opens the shared account without the first-run wizard, and has a way out.

const DEMO = {
  token: 'demo-token',
  user: { id: 'showbook-demo', email: 'demo@showbook.invalid', name: 'Demo', image: null },
};

test('opens the demo and signs out of it', async ({ page }) => {
  await stubTrpc(page);
  // Apple is on for the server too, but this isn't an Apple device.
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { demo: true, apple: true } }));
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/auth/demo-token', async (route) => {
    await held;
    await route.fulfill({ json: DEMO });
  });
  await page.goto('/');
  const demo = page.getByRole('button', { name: 'Try the demo' });
  await expect(demo).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in with Apple' })).toHaveCount(0);
  await demo.click();
  // The spinner is on the button that was tapped, not on Google's.
  await expect(demo.getByRole('progressbar')).toBeVisible();
  await expect(page.getByText('Sign in with Google')).toBeVisible();
  answer();
  const banner = page.getByText("You're in the demo. Changes aren't saved.");
  await expect(banner).toBeVisible({ timeout: 15_000 });
  // The banner takes its own space instead of covering the Home header.
  const strip = (await banner.boundingBox())!;
  const search = (await page.getByRole('button', { name: 'Search' }).first().boundingBox())!;
  expect(search.y).toBeGreaterThanOrEqual(strip.y + strip.height);
  await expect(page.getByText('Step 1 of 3')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await expect(banner).toHaveCount(0);
});

test('is not offered when the server has it off', async ({ page }) => {
  await stubTrpc(page);
  const asked = page.waitForResponse('**/api/auth/options');
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { demo: false } }));
  await page.goto('/');
  await asked;
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try the demo' })).toHaveCount(0);
});
