import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { seedSession, stubTrpc } from './helpers/session';

// The Live Activity's side in the app: when it starts, what it is given, and
// its page. `web-shims/live-activity-native.js` plays iOS; how iOS draws it is
// in the iPhone journey. SHOT_DIR=/tmp/shots saves the pages.

const SHOT_DIR = process.env.SHOT_DIR;
const EVENING = '2027-02-21T01:48:00Z';
const show = {
  id: 'golden-hour', kind: 'concert', state: 'ticketed', ticketStatus: null, date: '2027-02-20', endDate: null,
  seat: 'Sec C · Row 9 · 14–15', pricePaid: '120.00', ticketCount: 2, tourName: null, productionName: null,
  coverImageUrl: null, notes: 'Meet Maya by the fountain.', ticketUrl: 'https://tickets.example.com/1',
  venue: {
    id: 'greek', name: 'Greek Theatre', city: 'Berkeley', stateRegion: 'CA', country: 'US',
    latitude: 37.87, longitude: -122.25, googlePlaceId: null, photoUrl: null,
  },
  showPerformers: [
    { role: 'headliner', sortOrder: 0, characterName: null, performer: { id: 'p-gh', name: 'Golden Hour', imageUrl: null } },
  ],
  setlists: null,
  clock: {
    zone: 'PT', timeZone: 'America/Los_Angeles', start: '19:00', doors: '18:30', ends: '23:00',
    dayStartsAt: '2027-02-20T08:00:00.000Z', doorsAt: '2027-02-21T02:30:00.000Z', startsAt: '2027-02-21T03:00:00.000Z',
    endsAt: '2027-02-21T07:00:00.000Z', overAt: '2027-02-21T12:00:00.000Z',
  },
  plan: null,
  listing: null,
};

interface Phone {
  allowed: boolean;
  shown: { plan: Record<string, unknown>; links: { open: string; button: string }; staleAt: number | null } | null;
}
const phone = (page: Page) => page.evaluate(() => (window as unknown as { __liveActivity: Phone }).__liveActivity);

async function open(page: Page, { at = EVENING, allowed = true, path = '/show/golden-hour', stubs = {} as Record<string, unknown> } = {}) {
  await page.clock.install({ time: new Date(at) });
  await seedSession(page, { token: 'live', user: { id: 'live', email: 'live@showbook.dev', name: 'Live', image: null } });
  await stubTrpc(page, {
    'shows.detail': show,
    'shows.list': [show],
    'media.listForShow': [],
    'shows.songBadges': { badges: {}, titleToSongId: {} },
    'setlistIntel.trackPreviewsForShow': { previews: {} },
    'setlistIntel.predictedSetlist': { style: 'cold', reason: 'no_corpus' },
    ...stubs,
  });
  await page.addInitScript((allow) => {
    (window as unknown as { __liveActivity: Phone }).__liveActivity = { allowed: allow, shown: null };
    (window as unknown as { __opened: string[] }).__opened = [];
    window.open = (url) => ((window as unknown as { __opened: string[] }).__opened.push(String(url)), null);
  }, allowed);
  if (SHOT_DIR) {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript(() => {
      const insert = CSSStyleSheet.prototype.insertRule;
      CSSStyleSheet.prototype.insertRule = function (rule: string, index?: number) {
        return insert.call(this, rule.replace(/font-family:\s*(Figtree \d+)/g, 'font-family:"$1"'), index);
      };
    });
  }
  await page.goto(path);
}

async function shoot(page: Page, name: string, at?: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.fonts.ready);
  if (at) await page.getByTestId(at).evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
}

test('starts with the show, hides its details on request, and ends with it', async ({ page }) => {
  await open(page);
  const row = page.getByTestId('live-activity-row');
  await expect(row).toContainText('Preview & privacy', { timeout: 15_000 });
  let given = (await phone(page)).shown!;
  expect(given.plan).toMatchObject({ title: 'Golden Hour', place: 'Greek Theatre · Berkeley', foot: 'Pacific time' });
  expect(given.staleAt).toBe(Date.parse(show.clock.doorsAt));
  expect(given.links.button).toBe('showbook:///show/golden-hour?tickets=1');
  expect(JSON.stringify(given)).not.toMatch(/120|Maya|tickets\.example/);
  await shoot(page, 'live-row', 'live-activity-row');

  await row.click();
  const card = page.getByTestId('live-activity-card');
  await expect(card).toContainText('42m to doors');
  await expect(card).toContainText('Open tickets');
  await shoot(page, 'live-page');

  await page.getByText('Hide while locked').click();
  await expect(card).toContainText('Show tonight');
  await expect(card).not.toContainText('Golden Hour');
  given = (await phone(page)).shown!;
  expect(JSON.stringify(given.plan)).not.toMatch(/Golden|Greek|Sec C/);
  await shoot(page, 'live-private');

  await page.getByText('Show details').click();
  await expect(card).toContainText('Golden Hour');
  await page.clock.fastForward('01:15:00');
  await expect(card).toContainText('Live now');
  await page.clock.fastForward('04:00:00');
  await expect(page.getByText('No active show')).toBeVisible();
  expect((await phone(page)).shown).toBeNull();
  await shoot(page, 'live-ended');
  await page.getByText('Open Overview').last().click();
  await expect(page.getByTestId('show-hero')).toBeVisible();
  await expect(row).toHaveCount(0);
});

test('one that was swiped away comes back only when asked', async ({ page }) => {
  await open(page);
  const row = page.getByTestId('live-activity-row');
  await expect(row).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => ((window as unknown as { __liveActivity: Phone }).__liveActivity.shown = null));
  await page.clock.fastForward('02:00');
  await expect(row).toContainText('Off · Use Overview');
  expect((await phone(page)).shown).toBeNull();
  await row.click();
  await expect(page.getByText('Live Activity closed')).toBeVisible();
  await page.getByText('Show it again').click();
  await expect(page.getByTestId('live-activity-card')).toBeVisible();
  expect((await phone(page)).shown).not.toBeNull();
});

test('says so while Live Activities are off', async ({ page }) => {
  await open(page, { allowed: false });
  const row = page.getByTestId('live-activity-row');
  await expect(row).toContainText('Off · Use Overview', { timeout: 15_000 });
  await row.click();
  await expect(page.getByText('Live Activities are off')).toBeVisible();
  await shoot(page, 'live-off');
});

test('Open tickets on the lock screen goes on to the seller', async ({ page }) => {
  await open(page, { path: '/show/golden-hour?tickets=1' });
  await expect(page.getByTestId('show-hero')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual(['https://tickets.example.com/1']);
  await expect(page).not.toHaveURL(/tickets=1/);
});

/** A plan on top of a page with no Live Activity of its own. */
const FREE = {
  passAvailable: true, pass: null, passEmails: 0, emailImport: false, stores: [], webRefunded: false, followsOver: 0,
  subscription: {
    state: 'none', stores: [], sandbox: false, testMode: false, pretend: false, webCheckout: false, soldOnWeb: true, appStoreKey: null,
    period: null, endsAt: null, email: null, offer: { trialDays: 0, trialEndsAt: null, monthly: '$2.99', yearly: '$24.99' },
  },
};
test('with plans on, Free: none', async ({ page }) => {
  await open(page, { stubs: { 'subscription.status': null, 'pass.status': { ...FREE, tier: 'free' } } });
  await expect(page.getByTestId('show-hero')).toBeVisible({ timeout: 15_000 });
  await page.clock.fastForward('02:00');
  await expect(page.getByTestId('live-activity-row')).toHaveCount(0);
  expect((await phone(page)).shown).toBeNull();
  await shoot(page, 'live-row-before', 'note-card');
});

const PLANS = [
  ['Pro', { tier: 'pro' }, 1],
  ['the pass on this show', { tier: 'pass', pass: { id: show.id } }, 1],
  ['the pass on another show', { tier: 'pass', pass: { id: 'another' } }, 0],
] as const;
for (const [who, plan, rows] of PLANS) {
  test(`with plans on, ${who}: ${rows ? 'on' : 'none'}`, async ({ page }) => {
    await open(page, { stubs: { 'subscription.status': null, 'pass.status': { ...FREE, ...plan } } });
    await expect(page.getByTestId('show-hero')).toBeVisible({ timeout: 15_000 });
    if (!rows) await page.clock.fastForward('02:00');
    await expect(page.getByTestId('live-activity-row')).toHaveCount(rows);
  });
}

test('an account that has to subscribe gets none from its saved shows', async ({ page }) => {
  await open(page, { stubs: { 'subscription.status': FREE.subscription } });
  await page.clock.fastForward('02:00');
  expect((await phone(page)).shown).toBeNull();
});

test('hidden, the button only opens the app, and a show without a seller has none to open', async ({ page }) => {
  await open(page);
  await page.getByTestId('live-activity-row').click();
  await page.getByText('Hide while locked').click();
  await expect.poll(async () => (await phone(page)).shown?.links.button).toBe('showbook:///show/golden-hour');
  await page.getByText('Show details').click();
  await expect.poll(async () => (await phone(page)).shown?.links.button).toBe('showbook:///show/golden-hour?tickets=1');
});

test('works the same offline, from the saved copy', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('live-activity-row')).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    (navigator as Navigator & { connection?: EventTarget }).connection?.dispatchEvent(new Event('change'));
    window.dispatchEvent(new Event('offline'));
  });
  await expect.poll(async () => (await phone(page)).shown?.plan.foot).toBe('Plan saved offline');
});
