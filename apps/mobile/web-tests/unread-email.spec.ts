import { expect, test, type Page, type Route } from '@playwright/test';
import { goOffline } from './signin-states-helpers';

// An email that arrived while the reader was down, on a phone and an iPad. That
// it is found again when it is resent is tested in packages/api
// (email-forwarding.integration.test.ts).
//
// Set IMPORT_SHOTS=<dir> to also write captures.

const ID = '33333333-3333-4333-8333-333333333333';
const ADDRESS = 'tickets+qmz7h3xk2nbv5t8r4wjd6fpc@in.example.com';
const RECEIVED = '2027-02-20T23:12:00.000Z';

async function start(page: Page, { theme = 'light', pass = false } = {}) {
  const server = { state: 'waiting', writes: [] as { path: string; input: unknown }[] };
  await page.addInitScript((preference) => {
    localStorage.setItem('secureStore::showbook.auth.token', 'web-shim-test-token');
    localStorage.setItem('secureStore::showbook.auth.user', JSON.stringify({ id: 'web-shim-unread', email: 'fan@example.com', name: 'Fan', image: null }));
    localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    localStorage.setItem('secureStore::showbook.theme.preference', preference);
  }, theme);
  if (process.env.IMPORT_SHOTS) {
    // The web build leaves out the quotes that "Figtree 800" needs.
    await page.addInitScript(() => {
      const insert = CSSStyleSheet.prototype.insertRule;
      CSSStyleSheet.prototype.insertRule = function (rule, index) {
        return insert.call(this, rule.replace(/font-family:\s*(Figtree \d+)/g, 'font-family:"$1"'), index);
      };
    });
  }
  await page.route('**/api/trpc/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const batch = url.searchParams.get('batch') === '1';
    const raw = request.method() === 'POST' ? request.postData() : url.searchParams.get('input');
    const inputs = raw ? JSON.parse(raw) : {};
    const answers = (url.pathname.split('/api/trpc/')[1] ?? '').split(',').map((path, i) => {
      if (request.method() === 'POST') server.writes.push({ path, input: (batch ? inputs[i] : inputs)?.json });
      const data: Record<string, unknown> = {
        'emailForwarding.unread': { state: server.state, receivedAt: RECEIVED, address: ADDRESS },
        'emailForwarding.status': { configured: true, address: ADDRESS, receivedToday: 1, dailyCap: 25 },
        'emailForwarding.pending': { tickets: [], updates: [], unread: [{ id: ID, receivedAt: RECEIVED }], confirmation: null },
        'emailForwarding.pendingCount': { count: 0, unread: 1 },
        'emailForwarding.dismiss': { dismissed: 1 },
        'emailForwarding.review': { open: false, showId: null },
        'pass.status': pass ? { tier: 'pass', passAvailable: false, pass: { id: 'show-1' }, passEmails: 4, emailImport: true } : null,
      };
      return { result: { data: { json: data[path] ?? null } } };
    });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(batch ? answers : answers[0]) });
  });
  return server;
}

async function shoot(page: Page, name: string) {
  if (!process.env.IMPORT_SHOTS) return;
  await page.evaluate(() => {
    // Animated buttons set theirs inline, where the quotes are missing too.
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid="unread-email"] div')) {
      if (el.childElementCount === 0 && !getComputedStyle(el).fontFamily.includes('Figtree')) el.style.fontFamily = '"Figtree 700"';
    }
    return document.fonts.ready;
  });
  await page.screenshot({ path: `${process.env.IMPORT_SHOTS}/${name}.png` });
}

for (const [size, width, height, theme] of [['small phone', 320, 640, 'light'], ['phone', 390, 844, 'light'], ['iPad', 820, 1180, 'dark']] as const) {
  test(`an email that couldn't be read opens its review once it is, on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const server = await start(page, { theme, pass: true });
    await page.goto('/integrations/email');
    await page.getByTestId(`forwarding-unread-${ID}`).click();
    await expect(page.getByText('4 of 5 emails used. Sending this one again doesn’t use another.')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('unread-address')).toHaveText(ADDRESS);
    await expect(page.getByText('Your shows are unchanged')).toBeVisible();
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll('body *')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.right > document.documentElement.clientWidth + 1;
        }).length,
      ),
    ).toBe(0);
    await shoot(page, `${size}-unread`);
    await page.getByTestId('unread-check').click();
    await expect(page.getByText('Nothing new yet.')).toBeVisible();
    server.state = 'ticket';
    await page.getByTestId('unread-check').click();
    await page.waitForURL(`**/integrations/ticket/${ID}`);
    expect(server.writes).toEqual([]);
  });
}

test('it can be dismissed, and offline it says that it still waits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const server = await start(page);
  await page.goto(`/integrations/unread/${ID}`);
  await expect(page.getByTestId('unread-email')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Your free show pass')).toHaveCount(0);
  await page.getByTestId('unread-dismiss').click();
  await page.waitForURL('**/integrations/email');
  expect(server.writes).toEqual([{ path: 'emailForwarding.dismiss', input: { ids: [ID] } }]);
  await page.getByTestId(`forwarding-unread-${ID}`).click();
  await expect(page.getByTestId('unread-email')).toBeVisible();
  await goOffline(page);
  await expect(page.getByText('You’re offline. The email is still waiting.')).toBeVisible();
  await expect(page.getByTestId('unread-dismiss')).toBeDisabled();
});

test('one with no ticket in it leads to adding the show by hand', async ({ page }) => {
  const server = await start(page);
  server.state = 'nothing';
  await page.goto(`/integrations/unread/${ID}`);
  await expect(page.getByText('We couldn’t find a ticket in it')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Enter details by hand').click();
  await page.waitForURL('**/add');
});
