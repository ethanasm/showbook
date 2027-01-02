import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openChat, openLineup, openMore, openTicketStep } from './add-helpers';
import { test, expect, type Page } from '@playwright/test';

// Nothing goes to the AI service before the user has said yes: the chat, the
// poster and playbill readers ask first, a no sends nothing, and Me turns it
// off again. Writes PNGs to MOBILE_SHOTS_DIR.

const OUT_DIR = process.env.MOBILE_SHOTS_DIR ?? join(__dirname, '.screenshots');
const USER = { id: 'ai-user', email: 'ai@showbook.dev', name: 'Ada', image: null };
const PARSED = {
  headliner: 'Wolf Parade',
  venue_hint: null,
  date_hint: '2024-02-07',
  seat_hint: null,
  kind_hint: 'concert',
};

async function setup(page: Page, path: string, opts: { agreed?: boolean; failSave?: boolean; demo?: boolean } = {}) {
  const calls: string[] = [];
  const state = { holdPrefs: null as Promise<void> | null, acceptedAiAt: opts.agreed ? '2026-12-30T00:00:00.000Z' : null, failSave: opts.failSave };
  await page.addInitScript((userJson) => {
    window.localStorage.setItem('secureStore::showbook.auth.token', 'ai-token');
    window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
    window.localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
  }, JSON.stringify(opts.demo ? { ...USER, id: 'showbook-demo' } : USER));
  const preferences = () => ({
    compactMode: false,
    emailNotifications: true,
    setlistSpoilers: 'style_default',
    acceptedGmailScanAt: null,
    acceptedAiAt: state.acceptedAiAt,
  });
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const base = url.pathname.split('/api/trpc/')[1] ?? '';
    if (base.includes('preferences.get') && state.holdPrefs) await state.holdPrefs;
    const isBatch = url.searchParams.get('batch') === '1';
    const body = route.request().postData() ?? '';
    const results = (isBatch ? base.split(',') : [base]).map((proc) => {
      calls.push(proc);
      const ok = (json: unknown) => ({ result: { data: { json } } });
      if (proc === 'preferences.get') return ok({ preferences: preferences(), regions: [] });
      if (proc === 'preferences.setAiConsent') {
        if (state.failSave) {
          return { error: { json: { message: 'down', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 } } } };
        }
        state.acceptedAiAt = body.includes('"accepted":true') ? '2026-12-30T00:00:00.000Z' : null;
        return ok(preferences());
      }
      if (proc === 'enrichment.parseChat') return ok(PARSED);
      if (proc === 'enrichment.searchTM' || proc === 'venues.search') return ok([]);
      return ok(null);
    });
    await route.fulfill({ json: isBatch ? results : results[0] });
  });
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  return { calls, state };
}

const question = (page: Page) => page.getByTestId('ai-consent');
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(OUT_DIR, `ai-consent-${name}.png`) });
};

test.describe('AI consent', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.beforeAll(() => mkdirSync(OUT_DIR, { recursive: true }));

  test('chat asks first, and a no sends nothing', async ({ page }) => {
    const { calls } = await setup(page, '/add');
    await openChat(page);
    const box = page.getByTestId('add-chat-input');
    await box.fill('Wolf Parade Feb 7 2024');
    await page.getByTestId('add-chat-send').click();
    await expect(question(page)).toContainText('Groq');
    await expect(question(page)).toContainText('Langfuse');
    await expect(page.getByTestId('ai-consent-accept')).toBeInViewport();
    await shot(page, 'chat');
    await page.getByTestId('ai-consent-decline').click();
    await expect(question(page)).toHaveCount(0);
    await expect(box).toHaveValue('Wolf Parade Feb 7 2024');
    expect(calls).not.toContain('enrichment.parseChat');

    await page.getByTestId('add-chat-send').click();
    await page.getByTestId('ai-consent-accept').click();
    await expect(page.getByText('Filled in the form: Wolf Parade', { exact: false })).toBeVisible();
    await expect(question(page)).toHaveCount(0);

    // Asked once.
    await box.fill('at the Castro');
    await page.getByTestId('add-chat-send').click();
    await expect.poll(() => calls.filter((c) => c === 'enrichment.parseChat').length).toBe(2);
    expect(calls.filter((c) => c === 'preferences.setAiConsent')).toHaveLength(1);
  });

  test('says so when the answer cannot be saved, and sends nothing', async ({ page }) => {
    const { calls } = await setup(page, '/add', { failSave: true });
    await openChat(page);
    await page.getByTestId('add-chat-input').fill('Wolf Parade');
    await page.getByTestId('add-chat-send').click();
    await page.getByTestId('ai-consent-accept').click();
    await expect(question(page).getByText(/save your answer/)).toBeVisible();
    expect(calls).not.toContain('enrichment.parseChat');
  });

  test('the poster and playbill readers ask before the photo picker', async ({ page }) => {
    const { calls } = await setup(page, '/add');
    await page.getByRole('radio', { name: 'Festival', exact: true }).first().click();
    await openLineup(page);
    await page.getByTestId('extract-lineup-from-poster').click();
    await page.getByRole('button', { name: 'Pick a poster image' }).click();
    await expect(question(page)).toBeVisible();
    await shot(page, 'poster');
    await page.getByTestId('ai-consent-decline').click();
    await expect(question(page)).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByTestId('add-back').click();
    await page.getByRole('radio', { name: 'Theatre', exact: true }).first().click();
    await openTicketStep(page);
    await openMore(page);
    await page.getByTestId('extract-cast-from-playbill').click();
    await page.getByRole('button', { name: 'Pick a playbill image' }).click();
    await expect(question(page)).toBeVisible();
    await shot(page, 'playbill');
    expect(calls.some((c) => c.startsWith('enrichment.extract'))).toBe(false);
  });

  test('Me turns it on, with the question, and off, without', async ({ page }) => {
    const { state } = await setup(page, '/me');
    const toggle = page.getByRole('switch', { name: 'AI help' });
    await toggle.scrollIntoViewIfNeeded();
    await expect(toggle.locator('input')).not.toBeChecked();
    await shot(page, 'me');
    await toggle.click();
    await page.getByTestId('ai-consent-accept').click();
    await expect(toggle.locator('input')).toBeChecked();
    expect(state.acceptedAiAt).not.toBeNull();
    await toggle.click();
    await expect(toggle.locator('input')).not.toBeChecked();
    await expect(question(page)).toHaveCount(0);
    expect(state.acceptedAiAt).toBeNull();
  });

  test('in the demo, the switch follows the visitor\u2019s own answer', async ({ page }) => {
    const { calls } = await setup(page, '/me', { demo: true });
    const toggle = page.getByRole('switch', { name: 'AI help' });
    await toggle.click();
    await page.getByTestId('ai-consent-accept').click();
    await expect(toggle.locator('input')).toBeChecked();
    await toggle.click();
    await expect(toggle.locator('input')).not.toBeChecked();
    // Nothing is saved on the shared account.
    expect(calls).not.toContain('preferences.setAiConsent');
  });

  test('offline, saying yes shows an error', async ({ page, context }) => {
    const { calls } = await setup(page, '/add');
    await openChat(page);
    await page.getByTestId('add-chat-input').fill('Wolf Parade');
    await page.getByTestId('add-chat-send').click();
    await expect(question(page)).toBeVisible();
    await page.route('**/api/trpc/preferences.setAiConsent**', (route) => route.abort());
    await context.setOffline(true);
    await page.getByTestId('ai-consent-accept').click();
    await expect(question(page).getByText(/save your answer/)).toBeVisible();
    expect(calls).not.toContain('enrichment.parseChat');
  });

  test('closing the poster sheet while the answer loads asks nothing later', async ({ page }) => {
    const { state } = await setup(page, '/add');
    await page.getByRole('radio', { name: 'Festival', exact: true }).first().click();
    await openLineup(page);
    await page.getByTestId('extract-lineup-from-poster').click();
    let answer = () => {};
    state.holdPrefs = new Promise<void>((resolve) => (answer = resolve));
    const pick = page.getByRole('button', { name: 'Pick a poster image' });
    await pick.click();
    // One tap is enough: a second would open a second photo picker.
    await expect(pick).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(pick).toHaveCount(0);
    const loaded = page.waitForResponse('**/api/trpc/preferences.get**');
    answer();
    await loaded;
    await page.getByTestId('extract-lineup-from-poster').click();
    await expect(pick).toBeEnabled();
    await expect(question(page)).toHaveCount(0);
  });

  test('text typed while the answer loads is kept', async ({ page }) => {
    const { state } = await setup(page, '/add', { agreed: true });
    let answer = () => {};
    state.holdPrefs = new Promise<void>((resolve) => (answer = resolve));
    await openChat(page);
    const box = page.getByTestId('add-chat-input');
    await box.fill('Wolf Parade');
    await page.getByTestId('add-chat-send').click();
    await box.fill('Wolf Parade at the Castro');
    answer();
    await expect(page.getByText('Filled in the form: Wolf Parade', { exact: false })).toBeVisible();
    await expect(box).toHaveValue('Wolf Parade at the Castro');
  });
});
