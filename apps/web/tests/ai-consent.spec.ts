/**
 * Nothing goes to the AI service before the user has said yes: chat and
 * uploads ask first, a no sends nothing, and Settings turns it off again.
 */
import { test, expect, type Page } from '@playwright/test';
import { loginAndSeedAsWorker } from './helpers/auth';
import { openAddChat } from './helpers/add';
import { gotoSettings } from './helpers/settings';

const PARSED = {
  headliner: 'Wolf Parade',
  venue_hint: null,
  date_hint: '2024-02-07',
  seat_hint: null,
  kind_hint: 'concert',
};
const AI_PROCS = ['enrichment.parseChat', 'enrichment.extractFestivalLineup'];

/** Answers the AI calls without Groq and returns the ones that were made. */
async function stubAi(page: Page): Promise<string[]> {
  const sent: string[] = [];
  await page.route('**/api/trpc/**', async (route) => {
    const procs = new URL(route.request().url()).pathname.slice('/api/trpc/'.length).split(',');
    if (procs.length === 1 && AI_PROCS.includes(procs[0]!)) {
      sent.push(procs[0]!);
      await route.fulfill({ json: [{ result: { data: { json: PARSED } } }] });
      return;
    }
    await route.continue();
  });
  return sent;
}

const aiSwitch = (page: Page) => page.getByRole('main').getByRole('switch', { name: 'AI help' });
const question = (page: Page) => page.getByRole('dialog', { name: 'OK to use AI for this?' });

test('AI is asked for once, can be refused, and can be turned off', async ({ page }) => {
  await loginAndSeedAsWorker(page);
  const sent = await stubAi(page);

  // The seeded user has agreed. Turning it off needs no question.
  await gotoSettings(page);
  await expect(aiSwitch(page)).toBeChecked();
  await aiSwitch(page).click();
  await expect(aiSwitch(page)).not.toBeChecked();
  await expect(question(page)).toHaveCount(0);

  await page.goto('/add');
  const main = page.locator('main');
  await openAddChat(page);
  const box = main.getByPlaceholder(/Describe your show/i);
  await box.fill('Wolf Parade Feb 7 2024');
  await main.getByRole('button', { name: 'Send' }).click();
  await expect(question(page)).toContainText('Groq');
  await expect(question(page)).toContainText('Langfuse');
  await question(page).getByRole('button', { name: 'Not now' }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(box).toHaveValue('Wolf Parade Feb 7 2024');

  // A poster asks too, once it has been picked.
  await main.getByRole('button', { name: 'Festival', exact: true }).click();
  await page.locator('input[type="file"][accept*="pdf"]').first().setInputFiles({
    name: 'poster.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk', 'base64'),
  });
  await expect(question(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question(page)).toHaveCount(0);
  expect(sent).toEqual([]);

  await main.getByRole('button', { name: 'Send' }).click();
  await question(page).getByRole('button', { name: 'Yes, use AI' }).click();
  await expect(page.getByText(/Filled in the form: Wolf Parade/)).toBeVisible();
  expect(sent).toEqual(['enrichment.parseChat']);

  // Asked once.
  await box.fill('at the Castro');
  await main.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => sent.length).toBe(2);

  await gotoSettings(page);
  await expect(aiSwitch(page)).toBeChecked();
});

test('offline, saying yes shows an error and sends nothing', async ({ page, context }) => {
  await loginAndSeedAsWorker(page);
  const sent = await stubAi(page);
  await gotoSettings(page);
  await aiSwitch(page).click();
  await expect(aiSwitch(page)).not.toBeChecked();
  await page.goto('/add');
  const main = page.locator('main');
  await openAddChat(page);
  await main.getByPlaceholder(/Describe your show/i).fill('Wolf Parade');
  await main.getByRole('button', { name: 'Send' }).click();
  await expect(question(page)).toBeVisible();
  await context.setOffline(true);
  await question(page).getByRole('button', { name: 'Yes, use AI' }).click();
  await expect(question(page).getByRole('alert')).toContainText('save your answer');
  await question(page).getByRole('button', { name: 'Not now' }).click();
  await expect(question(page)).toHaveCount(0);
  await context.setOffline(false);
  expect(sent).toEqual([]);
});

test('in the demo, the switch follows the visitor’s own answer', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the demo' }).click();
  await page.waitForURL('**/home');
  await gotoSettings(page);
  await expect(aiSwitch(page)).not.toBeChecked();
  await aiSwitch(page).click();
  await question(page).getByRole('button', { name: 'Yes, use AI' }).click();
  await expect(aiSwitch(page)).toBeChecked();
  await aiSwitch(page).click();
  await expect(aiSwitch(page)).not.toBeChecked();
});
