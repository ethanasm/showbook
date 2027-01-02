import { expect, test, type Page } from '@playwright/test';

// Import tickets, from Add and back: each source, and what was typed staying.
// The server is stubbed. IMPORT_SHOTS=<dir> writes captures.

const ADDRESS = 'tickets+7f3ka9@in.example.test';
const EVENT = {
  tmEventId: 'tm-rent', name: 'Rent', date: '2027-03-06', venueName: 'Brava Theater Center', venueCity: 'San Francisco',
  kind: 'theatre', performers: [],
};

async function start(page: Page, { theme = 'light', pass = false } = {}) {
  let address: string | null = null;
  const server = { down: false, slow: null as Promise<void> | null, calls: [] as string[] };
  await page.addInitScript(({ preference, shots }) => {
    localStorage.setItem('secureStore::showbook.auth.token', 'web-shim-test-token');
    localStorage.setItem('secureStore::showbook.auth.user', JSON.stringify({ id: 'web-shim-list', email: 'fan@example.com', name: 'Fan', image: null }));
    localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    localStorage.setItem('secureStore::showbook.theme.preference', preference);
    if (!shots) return;
    // The web build leaves out the quotes that "Figtree 800" needs.
    const insert = CSSStyleSheet.prototype.insertRule;
    CSSStyleSheet.prototype.insertRule = function (rule, index) {
      return insert.call(this, rule.replace(/font-family:\s*(Figtree \d+)/g, 'font-family:"$1"'), index);
    };
  }, { preference: theme, shots: Boolean(process.env.IMPORT_SHOTS) });
  await page.route('**/api/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes('fetchTMEventByUrl')) await server.slow;
    const answers = (url.pathname.split('/api/trpc/')[1] ?? '').split(',').map((path) => {
      server.calls.push(path);
      if (path === 'enrichment.fetchTMEventByUrl' && server.down) {
        return { error: { json: { message: 'Event not found on Ticketmaster', code: -32004, data: { code: 'NOT_FOUND', httpStatus: 404 } } } };
      }
      if (path === 'emailForwarding.enable') address = ADDRESS;
      const data: Record<string, unknown> = {
        'emailForwarding.status': { configured: true, address, receivedToday: 0, dailyCap: 25 },
        'emailForwarding.pending': { tickets: [], updates: [], unread: [], confirmation: null },
        'emailForwarding.pendingCount': { count: 0, unread: 0 },
        'emailForwarding.enable': { address },
        'enrichment.fetchTMEventByUrl': EVENT,
        'pass.status': pass
          ? { tier: 'pass', passAvailable: false, pass: { id: 's', title: 'Come From Away', day: 'Sat, Feb 20, 2027', start: '7 PM PT' }, passEmails: 5, emailImport: true }
          : null,
      };
      return { result: { data: { json: data[path] ?? null } } };
    });
    const failed = answers.some((answer) => 'error' in answer);
    await route.fulfill({
      status: failed ? 404 : 200,
      contentType: 'application/json',
      body: JSON.stringify(url.searchParams.get('batch') === '1' ? answers : answers[0]),
    });
  });
  await page.goto('/add');
  await page.getByTestId('title-input').fill('Wolf Parade', { timeout: 20_000 });
  return server;
}

async function shoot(page: Page, name: string) {
  if (!process.env.IMPORT_SHOTS) return;
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('div')) {
      if (el.childElementCount === 0 && !getComputedStyle(el).fontFamily.includes('Figtree')) el.style.fontFamily = '"Figtree 700"';
    }
    return document.fonts.ready;
  });
  await page.screenshot({ path: `${process.env.IMPORT_SHOTS}/${name}.png` });
}

const title = (page: Page) => page.getByTestId('title-input');
const openList = (page: Page) => page.getByTestId('add-import-open').click();

for (const [size, width, height, theme] of [['small phone', 320, 640, 'light'], ['phone', 390, 844, 'dark'], ['iPad', 820, 1180, 'light']] as const) {
  test(`every way out of the list leads back to what was typed, on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await start(page, { theme, pass: size === 'small phone' });
    await openList(page);
    await expect(page.getByTestId('import-list')).toBeVisible();
    await expect(title(page)).toBeHidden();
    if (size === 'small phone') await expect(page.getByText('5 of 5 emails used. Wallet uses none.')).toBeVisible();
    // Nothing is cut off sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shoot(page, `list-${size}`);

    await page.getByTestId('import-by-hand').click();
    await expect(title(page)).toHaveValue('Wolf Parade');

    await openList(page);
    await page.getByTestId('add-flyer').click();
    await page.getByTestId('flyer-by-hand').click();
    await expect(title(page)).toHaveValue('Wolf Parade');
    await expect(page.getByTestId('import-list')).toHaveCount(0);

    // Back goes one screen at a time.
    await openList(page);
    await page.getByTestId('add-flyer').click();
    await page.getByTestId('flyer-back').click();
    await page.getByTestId('import-back').click();
    await expect(title(page)).toHaveValue('Wolf Parade');

    // Forwarding asks first, and says no to nothing else.
    await openList(page);
    await page.getByTestId('add-email-import').click();
    await expect(page.getByText('Turn on forwarding?')).toBeVisible();
    await shoot(page, `forward-${size}`);
    await page.getByTestId('forwarding-by-hand').click();
    await expect(title(page)).toHaveValue('Wolf Parade');
    await openList(page);
    await page.getByTestId('add-email-import').click();
    await page.getByTestId('forwarding-enable').click();
    await expect(page.getByTestId('forwarding-address')).toHaveText(ADDRESS);
  });
}

test('a Ticketmaster link fills the form, and one that fails keeps the link', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const server = await start(page);
  await openList(page);
  await page.getByTestId('add-link-import').click();
  await page.getByTestId('import-link').fill('https://www.ticketmaster.com/rent/event/1C00');
  server.down = true;
  await page.getByTestId('import-link-fill').click();
  await expect(page.getByText('We couldn’t find that event.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('import-link')).toHaveValue('https://www.ticketmaster.com/rent/event/1C00');
  await shoot(page, 'link-failed');

  server.down = false;
  await page.getByTestId('import-link-fill').click();
  await expect(page.getByTestId('import-list')).toHaveCount(0);
  await expect(page.locator('input[value="Rent"]').first()).toBeVisible();
  expect(server.calls).not.toContain('shows.create');
});

test('an event that arrives after the list was left changes nothing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const server = await start(page);
  let answer = () => {};
  server.slow = new Promise((resolve) => {
    answer = resolve;
  });
  await openList(page);
  await page.getByTestId('add-link-import').click();
  await expect(page.getByTestId('add-link-import')).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('import-link').fill('https://www.ticketmaster.com/rent/event/1C00');
  await page.getByTestId('import-link-fill').click();
  await page.getByTestId('import-by-hand').click();
  const arrived = page.waitForResponse(/fetchTMEventByUrl/);
  answer();
  await (await arrived).finished();
  await expect(title(page)).toHaveValue('Wolf Parade');
  await expect(page.locator('input[value="Rent"]')).toHaveCount(0);
});
