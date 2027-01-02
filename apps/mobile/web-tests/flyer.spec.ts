import { expect, test, type Page, type Route } from '@playwright/test';
import { goOffline } from './signin-states-helpers';

// A flyer read, checked and put on a saved run, on a phone and on an iPad. The
// server is stubbed: what the flyer fits is decided there and tested in
// packages/api (flyer.integration.test.ts).
//
// Set IMPORT_SHOTS=<dir> to also write captures.

const SHOW = {
  id: '33333333-3333-4333-8333-333333333333', state: 'watching', kind: 'theatre', title: 'Rent', venueName: 'SF Playhouse', venueCity: 'San Francisco',
  timeZone: 'America/Los_Angeles', date: null, time: null, seat: null, pricePaid: null, ticketCount: 1,
  notes: 'Ask Jules about the run.', saleReminder: false,
};
const stop = (city: string, venue: string, monthDay: string) => ({ city, venue, monthDay, year: null, time: null });
const FLYER = {
  title: 'Rent', kind: 'theatre', link: null,
  stops: [stop('San Francisco', 'Brava Theater Center', '03-06'), stop('Oakland', 'Oakland Theater', '03-13')],
};
const RUN = { step: 'run', certain: false, shows: [SHOW], listings: [] as object[] };
const LISTED = {
  ...RUN, listings: [{ id: '44444444-4444-4444-8444-444444444444', time: '19:30', timeZone: 'America/Los_Angeles', date: '2031-03-06', venueName: 'Brava Theater Center' }],
};
const LIMIT = { limit: 'ai', resetsAt: '2031-01-02T00:00:00.000Z' };
type Answers = { read?: () => object | { refused: object }; review?: () => object; refuse?: string; theme?: string };

async function start(page: Page, { read = () => FLYER, review = () => RUN, refuse = '', theme = 'light' }: Answers = {}) {
  const writes: { path: string; input: Record<string, unknown> }[] = [];
  await page.addInitScript((preference) => {
    localStorage.setItem('secureStore::showbook.auth.token', 'web-shim-test-token');
    localStorage.setItem('secureStore::showbook.auth.user', JSON.stringify({ id: 'web-shim-flyer', email: 'fan@example.com', name: 'Fan', image: null }));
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
      const no = (code: string, httpStatus: number, more = {}) => ({ error: { json: { message: 'No', code: -32009, data: { code, httpStatus, path, ...more } } } });
      if (path === refuse) return no('CONFLICT', 409);
      const flyer = path === 'enrichment.readFlyer' ? read() : null;
      if (flyer && 'refused' in flyer) return no('TOO_MANY_REQUESTS', 429, flyer.refused as object);
      const data: Record<string, unknown> = {
        'preferences.get': { preferences: { acceptedAiAt: '2026-01-01T00:00:00.000Z' }, regions: [] },
        'enrichment.readFlyer': flyer,
        'enrichment.reviewFlyer': path === 'enrichment.reviewFlyer' ? review() : null,
        'enrichment.linkFlyer': { result: 'linked' },
        'shows.create': { id: input.id },
      };
      return { result: { data: { json: data[path] ?? null } } };
    });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(batch ? answers : answers[0]) });
  });
  return writes;
}

const shoot = async (page: Page, name: string) => {
  if (!process.env.IMPORT_SHOTS) return;
  await page.evaluate(() => {
    // Animated buttons set theirs inline, where the quotes are missing too.
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid^="flyer-"] div')) {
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

/** Opens the scan and picks a picture of a poster, drawn here. */
async function scan(page: Page, poster: Buffer) {
  await page.evaluate((uri) => {
    (window as unknown as { __pickedImage: string }).__pickedImage = uri;
  }, `data:image/png;base64,${poster.toString('base64')}`);
  await page.getByTestId('flyer-choose').click();
}
let poster: Buffer;
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 900, height: 620 } });
  await page.setContent(`<body style="margin:0;background:#1a0508;color:#ffd166;font:800 130px sans-serif;padding:60px">RENT
    <p style="font-size:34px;color:#fff">San Francisco, Brava Theater Center, Mar 6<br>Oakland, Oakland Theater, Mar 13</p>`);
  poster = await page.screenshot({ clip: { x: 0, y: 0, width: 900, height: 620 } });
  await page.close();
});
const year = '2031';

for (const [size, width, height] of [['phone', 390, 844], ['small phone', 320, 640], ['iPad', 820, 1180], ['wide iPad', 1194, 834]] as const) {
  test(`a listing goes on the saved run only when told to, on a ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    let listed = false;
    const writes = await start(page, { review: () => (listed ? LISTED : RUN), theme: size === 'iPad' ? 'dark' : 'light' });
    await page.goto('/add/flyer');
    await expect(page.getByTestId('flyer-scan')).toBeVisible({ timeout: 20_000 });
    await shoot(page, `${size}-flyer-scan`);
    await scan(page, poster);
    await expect(page.getByTestId('flyer-check')).toBeVisible();
    // No stop is picked for the person, and the year is asked.
    await expect(page.getByTestId('flyer-venue')).toHaveValue('');
    await page.getByTestId('flyer-stop-1').click();
    await expect(page.getByTestId('flyer-venue')).toHaveValue('Oakland Theater');
    await page.getByTestId('flyer-stop-0').click();
    await page.getByTestId('flyer-review').click();
    await expect(page.getByText('Enter a four-digit year.')).toBeVisible();
    await page.getByTestId('flyer-year').fill(year);
    await noSideScroll(page);
    await shoot(page, `${size}-flyer-check`);
    await page.getByTestId('flyer-review').click();
    await expect(page.getByText('Wait for a confirmed time?')).toBeVisible();
    await shoot(page, `${size}-flyer-wait`);
    listed = true;
    await page.getByTestId('flyer-recheck').click();
    await expect(page.getByText('Link this performance?')).toBeVisible();
    await expect(page.getByText('Ask Jules about the run.')).toBeVisible();
    await noSideScroll(page);
    await shoot(page, `${size}-flyer-link`);
    expect(writes.map((w) => w.path)).toEqual(['enrichment.readFlyer']);
    await page.getByTestId('flyer-link-run').click();
    await page.waitForURL(`**/show/${SHOW.id}`);
    expect(writes.at(-1)).toEqual({ path: 'enrichment.linkFlyer', input: { showId: SHOW.id, performanceId: LISTED.listings[0].id, link: null } });
  });
}

/** From the scan to the review of the first stop. */
async function toReview(page: Page) {
  await page.goto('/add/flyer');
  await scan(page, poster);
  await page.getByTestId('flyer-stop-0').click();
  await page.getByTestId('flyer-year').fill(year);
  await page.getByTestId('flyer-review').click();
}

test('a new watch is never a ticket, and a second try sends the same id', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const writes = await start(page, { review: () => ({ step: 'new', certain: false, shows: [], listings: [] }), refuse: 'shows.create' });
  await toReview(page);
  await expect(page.getByText('Create a new watch')).toBeVisible();
  for (const tries of [1, 2]) {
    await page.getByTestId('flyer-save').click();
    await expect.poll(() => writes.filter((w) => w.path === 'shows.create').length).toBe(tries);
    await expect(page.getByText('That didn’t save.', { exact: false })).toBeVisible();
  }
  const [first, second] = writes.filter((w) => w.path === 'shows.create').map((w) => w.input);
  expect(second).toEqual(first);
  expect(first).toMatchObject({ kind: 'theatre', hasTickets: false, date: `${year}-03-06`, venue: { name: 'Brava Theater Center', city: 'San Francisco' } });
});

test('a listing that changed meanwhile is asked about again', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, { review: () => LISTED, refuse: 'enrichment.linkFlyer' });
  await toReview(page);
  await page.getByTestId('flyer-link-run').click();
  await expect(page.getByText('changed since you opened this', { exact: false })).toBeVisible();
});

test('at the daily limit, and when nothing was read, the details can go in by hand', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  let blank = false;
  let onPass = false;
  await start(page, { read: () => (blank ? { title: null, kind: null, link: null, stops: [], onPass } : { refused: { dailyLimit: LIMIT } }) });
  await page.goto('/add/flyer');
  await scan(page, poster);
  await expect(page.getByTestId('daily-limit-notice')).toBeVisible();
  // Said once, on the page, and not in a toast as well.
  await expect(page.getByText('Daily limit reached')).toHaveCount(1);
  await shoot(page, 'small phone-flyer-limit');
  blank = true;
  await scan(page, poster);
  await expect(page.getByText('We couldn’t read this one')).toBeVisible();
  // The same photo can be read again. A pass has no other one.
  await page.getByTestId('flyer-again').click();
  await expect(page.getByTestId('flyer-choose')).toBeVisible();
  onPass = true;
  await page.getByTestId('flyer-again').click();
  await expect(page.getByText('not another one', { exact: false })).toBeVisible();
  await expect(page.getByTestId('flyer-choose')).toHaveCount(0);
  await page.getByTestId('flyer-by-hand').click();
  await page.waitForURL('**/add');
});

test('with two saved runs, only the one picked is linked', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const other = { ...SHOW, id: '55555555-5555-4555-8555-555555555555', notes: 'With Sam.' };
  const writes = await start(page, { review: () => ({ ...LISTED, shows: [SHOW, other] }) });
  await toReview(page);
  await expect(page.getByTestId('flyer-link-run')).toBeDisabled();
  await page.getByTestId(`flyer-show-${other.id}`).click();
  await noSideScroll(page);
  await shoot(page, 'phone-flyer-two-runs');
  await page.getByTestId('flyer-link-run').click();
  await page.waitForURL(`**/show/${other.id}`);
  expect(writes.at(-1)).toMatchObject({ path: 'enrichment.linkFlyer', input: { showId: other.id } });
});

test('offline, what was typed stays', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await page.goto('/add/flyer');
  await scan(page, poster);
  await page.getByTestId('flyer-stop-0').click();
  await page.getByTestId('flyer-year').fill(year);
  await goOffline(page);
  await expect(page.getByText('What you entered stays here.', { exact: false })).toBeVisible();
  await expect(page.getByTestId('flyer-review')).toBeDisabled();
  await expect(page.getByTestId('flyer-year')).toHaveValue(year);
});
