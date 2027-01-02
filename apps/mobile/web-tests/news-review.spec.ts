import { expect, test, type Page, type Route } from '@playwright/test';

// A presale and a venue's message reviewed on a phone and on an iPad. The
// server is stubbed: what fits which show is decided there and tested in
// packages/api (show-news.integration.test.ts).
//
// Set IMPORT_SHOTS=<dir> to also write captures.

const ID = '22222222-2222-4222-8222-222222222222';
const SHOW = {
  id: 'show-1', state: 'watching', kind: 'concert', title: 'North Coast', venueName: 'The Independent', venueCity: 'San Francisco',
  timeZone: 'America/Los_Angeles', date: '2027-04-10', time: '20:00', seat: null, pricePaid: null, ticketCount: 1,
  notes: 'Ask Sam to come.', saleReminder: false,
};
const ABOUT = {
  headliner: 'North Coast', production_name: null, venue_name: 'The Independent', venue_city: 'San Francisco', date: '2027-04-10',
  time: null, link: 'https://tickets.example.com/north-coast', from: 'venue.example.com',
};
const SALE = {
  ...ABOUT, kind: 'sale', program: 'Member presale', hasCode: true,
  opens: { date: '2027-03-03', time: '10:00', zone: 'PT' }, closes: { date: '2027-03-04', time: '18:00', zone: 'PT' },
};
const INFO = { ...ABOUT, kind: 'info', instructions: ['Clear bags only.'], doors: '18:15', entrance: 'South lobby' };
const EMPTY = { doors: null, entrance: null, instructions: [] };
const base = { open: true, id: ID, receivedAt: '2027-02-20T23:12:00.000Z', saved: false, step: 'save', update: SALE, show: SHOW, choices: [], current: EMPTY };

async function start(page: Page, news: (showId?: string) => object, { theme = 'light', refuse = '' } = {}) {
  const writes: { path: string; input: Record<string, unknown> }[] = [];
  await page.addInitScript((preference) => {
    localStorage.setItem('secureStore::showbook.auth.token', 'web-shim-test-token');
    localStorage.setItem('secureStore::showbook.auth.user', JSON.stringify({ id: 'web-shim-news', email: 'fan@example.com', name: 'Fan', image: null }));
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
      const input = (batch ? inputs[i] : inputs)?.json ?? {};
      if (request.method() === 'POST') writes.push({ path, input });
      if (path === refuse) {
        return { error: { json: { message: 'No', code: -32009, data: { code: 'CONFLICT', httpStatus: 409, path } } } };
      }
      const data: Record<string, unknown> = {
        'emailForwarding.news': news(input.showId),
        'emailForwarding.status': { configured: true, address: 'tickets+fan@in.example.com', receivedToday: 1, dailyCap: 25 },
        'emailForwarding.pending': { tickets: [], updates: [{ id: ID, receivedAt: base.receivedAt, ...SALE }], confirmation: null },
        'emailForwarding.pendingCount': { count: 1 },
        'emailForwarding.revealCode': { code: 'NC-7QX4' },
        'emailForwarding.saveNews': { saved: true },
        'emailForwarding.dropNews': { dropped: true },
      };
      return { result: { data: { json: data[path] ?? null } } };
    });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(batch ? answers : answers[0]) });
  });
  return writes;
}

const openNews = (page: Page) => page.goto(`/integrations/news/${ID}`);
const shoot = async (page: Page, name: string) => {
  if (!process.env.IMPORT_SHOTS) return;
  await page.evaluate(() => {
    // Animated buttons set theirs inline, where the quotes are missing too.
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid^="news-"] div')) {
      if (el.childElementCount === 0 && !getComputedStyle(el).fontFamily.includes('Figtree')) el.style.fontFamily = '"Figtree 700"';
    }
    return document.fonts.ready;
  });
  await page.screenshot({ path: `${process.env.IMPORT_SHOTS}/${name}.png` });
};
const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('body *')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > document.documentElement.clientWidth + 1;
      }).length,
    ),
  ).toBe(0);

for (const [size, width, height] of [['phone', 390, 844], ['small phone', 320, 640], ['iPad', 820, 1180]] as const) {
  test(`a presale is saved with its code hidden, on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const writes = await start(page, () => base);
    await page.goto('/integrations/email');
    await page.getByTestId(`forwarding-news-${ID}`).click();
    await expect(page.getByText('Private presale')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Wed, Mar 3, 2027, 10 AM PT')).toBeVisible();
    await expect(page.getByText('Presale page on tickets.example.com')).toBeVisible();
    await noSideScroll(page);
    await shoot(page, `${size}-presale`);
    expect(writes).toEqual([]);
    await page.getByTestId('news-reveal').click();
    await expect(page.getByTestId('news-code')).toHaveText('NC-7QX4');
    await noSideScroll(page);
    await page.getByTestId('news-reveal').click();
    await expect(page.getByTestId('news-code')).toHaveText('••••••');
    await page.getByTestId('news-save').click();
    await page.waitForURL(`**/show/${SHOW.id}`);
    expect(writes.map((w) => w.path).filter((p) => p.startsWith('emailForwarding'))).toEqual(['emailForwarding.revealCode', 'emailForwarding.saveNews']);
  });
}

test('new doors wait for an answer, and a correction is what gets saved', async ({ page }) => {
  await page.setViewportSize({ width: 1194, height: 834 });
  const writes = await start(
    page,
    () => ({ ...base, update: INFO, show: { ...SHOW, state: 'ticketed' }, current: { doors: '18:30', entrance: 'main entrance', instructions: [] } }),
    { theme: 'dark' },
  );
  await openNews(page);
  await expect(page.getByText('Your entry has changed')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('The show still starts at 8 PM PT.')).toBeVisible();
  await expect(page.getByTestId('news-save')).toBeDisabled();
  await page.getByTestId('news-doors-fresh').click();
  await shoot(page, 'iPad-entry-dark');
  await page.getByTestId('news-doors-own').click();
  await page.getByTestId('news-own-doors').fill('six');
  await page.getByTestId('news-save').click();
  await expect(page.getByText('Enter a time like 6:15 PM.')).toBeVisible();
  await page.getByTestId('news-own-doors').fill('6:20 pm');
  await page.getByTestId('news-entrance').fill('North door');
  await page.getByTestId('news-save').click();
  await expect.poll(() => writes.map((w) => w.input)).toEqual([{ id: ID, showId: SHOW.id, doors: '18:20', entrance: 'North door' }]);
});

test('a saved email whose plan was edited since offers to remove it, never to skip it', async ({ page }) => {
  await start(page, () => ({
    ...base, saved: true, update: INFO, show: { ...SHOW, state: 'ticketed' }, current: { doors: '18:20', entrance: 'East gate', instructions: [] },
  }));
  await openNews(page);
  await expect(page.getByText('From the venue')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('news-skip')).toHaveText('Remove');
  await expect(page.getByText('View show')).toBeVisible();
  await expect(page.getByTestId('news-save')).toHaveCount(0);
});

test('an email that could be for two shows asks which, and Skip deletes it', async ({ page }) => {
  const later = { ...SHOW, id: 'show-2', date: '2027-04-11' };
  const writes = await start(page, (showId) => (showId ? { ...base, show: later } : { ...base, step: 'which', show: null, choices: [SHOW, later] }));
  await openNews(page);
  await expect(page.getByText('Which show is this about?')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('news-continue')).toBeDisabled();
  await page.getByText('Sun, Apr 11, 2027, 8 PM PT').click();
  await page.getByTestId('news-continue').click();
  await expect(page.getByText('Private presale')).toBeVisible();
  await page.getByTestId('news-skip').click();
  await expect.poll(() => writes.map((w) => w.path)).toEqual(['emailForwarding.dropNews']);
});

test('a presale for a show with tickets offers nothing to save', async ({ page }) => {
  await start(page, () => ({ ...base, step: 'bought', show: { ...SHOW, state: 'ticketed' } }));
  await openNews(page);
  await expect(page.getByText('You already have tickets')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('news-save')).toHaveCount(0);
  await expect(page.getByTestId('news-code')).toHaveCount(0);
  await shoot(page, 'phone-bought');
});

test('a change of plans goes on the show when the person says so', async ({ page }) => {
  const update = {
    ...ABOUT, kind: 'change', change: 'date', new_date: '2027-05-01', new_time: '19:30', new_venue: null,
    refund_by: { date: '2027-04-20', time: '17:00', zone: 'PT' },
  };
  const writes = await start(page, () => ({ ...base, update, applies: true, show: { ...SHOW, state: 'ticketed' } }));
  await openNews(page);
  await expect(page.getByText('This show has a new date')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Sat, May 1, 2027')).toBeVisible();
  await expect(page.getByText('Edit my show')).toHaveCount(0);
  await shoot(page, 'phone-change');
  await page.getByTestId('news-save').click();
  await expect.poll(() => writes).toEqual([{ path: 'emailForwarding.saveNews', input: { id: ID, showId: SHOW.id } }]);
  await expect(page).toHaveURL(/\/show\/show-1$/);
});

test('a save that no longer fits says so', async ({ page }) => {
  await start(page, () => base, { refuse: 'emailForwarding.saveNews' });
  await openNews(page);
  await page.getByTestId('news-save').click();
  await expect(page.getByText('This email was taken care of somewhere else', { exact: false })).toBeVisible();
});
