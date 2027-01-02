import { mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { seedSession, stubTrpc } from './helpers/session';

// The show page across one show's life: before the night, on it, without a
// photo or a connection, and afterwards. Times are the venue's (Berkeley),
// while the browser runs in UTC.
//
// SHOT_DIR=/tmp/shots SHOT_ART=photo.jpg also saves each scene at three sizes.

const SHOT_DIR = process.env.SHOT_DIR;
const PHOTO = 'https://photos.example.com/golden-hour.jpg';
const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const WEEK_BEFORE = '2027-02-12T20:00:00Z';
const THAT_EVENING = '2027-02-21T01:48:00Z';
const DAYS_AFTER = '2027-02-25T20:00:00Z';

const CLOCK = {
  zone: 'PT',
  start: '19:00',
  doors: null as string | null,
  ends: null as string | null,
  dayStartsAt: '2027-02-20T08:00:00.000Z',
  doorsAt: null as string | null,
  startsAt: '2027-02-21T03:00:00.000Z',
  endsAt: null as string | null,
  overAt: '2027-02-21T12:00:00.000Z',
};
const PLAN = { doors: '18:30', ends: '23:00', entrance: 'North gate', entryNotes: 'Clear bags only · No glass.' };
const EVENING = {
  clock: { ...CLOCK, doors: '18:30', doorsAt: '2027-02-21T02:30:00.000Z', ends: '23:00', endsAt: '2027-02-21T07:00:00.000Z' },
  plan: { ...PLAN, updatedAt: '2027-02-21T01:34:00.000Z' },
  listing: { source: 'ticketmaster', checkedAt: '2027-02-21T01:18:00.000Z' },
};

const show = (over: Record<string, unknown> = {}) => ({
  id: 'golden-hour',
  kind: 'concert',
  state: 'ticketed',
  ticketStatus: null,
  date: '2027-02-20',
  endDate: null,
  seat: 'Sec C · Row 9 · 14–15',
  pricePaid: '120.00',
  ticketCount: 2,
  tourName: null,
  productionName: null,
  coverImageUrl: null,
  notes: 'Meet Maya by the fountain.',
  ticketUrl: 'https://tickets.example.com/1',
  venue: {
    id: 'greek', name: 'Greek Theatre', city: 'Berkeley', stateRegion: 'CA', country: 'US',
    latitude: 37.87, longitude: -122.25, googlePlaceId: null, photoUrl: null,
  },
  showPerformers: [
    { role: 'headliner', sortOrder: 0, characterName: null, performer: { id: 'p-gh', name: 'Golden Hour', imageUrl: PHOTO } },
  ],
  setlists: null,
  clock: CLOCK,
  plan: null,
  listing: { source: 'ticketmaster', checkedAt: '2027-02-10T04:10:00.000Z' },
  ...over,
});
const noPhoto = [
  { role: 'headliner', sortOrder: 0, characterName: null, performer: { id: 'p-gh', name: 'Golden Hour', imageUrl: null } },
];

async function open(
  page: Page,
  detail: ReturnType<typeof show>,
  at: string,
  stubs: Record<string, unknown> = {},
  photo: 'ok' | 'broken' = 'ok',
): Promise<void> {
  await page.clock.install({ time: new Date(at) });
  await seedSession(page, {
    token: 'show-night', user: { id: 'show-night', email: 'show-night@showbook.dev', name: 'Show Night', image: null },
  });
  await page.route('https://photos.example.com/**', (route) =>
    photo === 'broken'
      ? route.fulfill({ status: 404 })
      : route.fulfill({
          contentType: 'image/jpeg',
          body: process.env.SHOT_ART ? readFileSync(process.env.SHOT_ART) : Buffer.from(PIXEL, 'base64'),
        }),
  );
  await stubTrpc(page, {
    'shows.detail': detail,
    'shows.list': [],
    'media.listForShow': [],
    'shows.songBadges': { badges: {}, titleToSongId: {} },
    'setlistIntel.trackPreviewsForShow': { previews: {} },
    'setlistIntel.predictedSetlist': { style: 'cold', reason: 'no_corpus' },
    ...stubs,
  });
  // React Native web writes `font-family: Figtree 700` without quotes, which a browser drops.
  if (SHOT_DIR) {
    await page.addInitScript(() => {
      const insert = CSSStyleSheet.prototype.insertRule;
      CSSStyleSheet.prototype.insertRule = function (rule: string, index?: number) {
        return insert.call(this, rule.replace(/font-family:\s*(Figtree \d+)/g, 'font-family:"$1"'), index);
      };
    });
  }
  await page.goto('/show/golden-hour');
  await expect(page.getByTestId('show-hero')).toBeVisible({ timeout: 15_000 });
}

async function goOffline(page: Page, offline = true): Promise<void> {
  await page.evaluate((off) => {
    Object.defineProperty(navigator, 'onLine', { value: !off, configurable: true });
    (navigator as Navigator & { connection?: EventTarget }).connection?.dispatchEvent(new Event('change'));
    window.dispatchEvent(new Event(off ? 'offline' : 'online'));
  }, offline);
}

test('before the night: the seat, the days left and the tickets', async ({ page }) => {
  await open(page, show(), WEEK_BEFORE);
  await expect(page.getByTestId('show-stub')).toContainText('8 days to go');
  await expect(page.getByTestId('show-status')).toHaveText('Have tickets');
  await expect(page.getByTestId('action-open-tickets')).toBeVisible();
  await expect(page.getByTestId('ticket-card')).toContainText('$120.00 USD');
  await expect(page.getByTestId('note-card')).toContainText('Meet Maya');
  await expect(page.getByTestId('show-hero-stage')).toHaveCount(0);
});

test('the free pass is on the page while it can run, and gone once the show is cancelled', async ({ page }) => {
  const stubs = {
    'subscription.status': null,
    'pass.status': {
      tier: 'pass', passAvailable: false, pass: { id: 'golden-hour', title: 'Golden Hour', until: null }, emailImport: true,
      passEmails: 0, subscription: null, stores: [], webRefunded: false, followsOver: 0,
    },
  };
  let detail = show();
  await open(page, detail, WEEK_BEFORE, { ...stubs, 'shows.detail': () => detail });
  await expect(page.getByTestId('show-pass-card')).toContainText('Waiting for a new date');
  detail = show({ ticketStatus: 'cancelled' });
  await page.reload();
  await expect(page.getByTestId('show-status')).toHaveText('Cancelled');
  await expect(page.getByTestId('show-pass-card')).toHaveCount(0);
});

test('on the night: the wide photo, the wait for doors, and where times came from', async ({ page }) => {
  await open(page, show(EVENING), THAT_EVENING);
  await expect(page.getByTestId('show-hero-stage')).toBeVisible();
  await expect(page.getByTestId('show-stub')).toContainText('42m');
  await expect(page.getByTestId('show-hero')).toContainText('Doors 6:30 PM PT');
  const card = page.getByTestId('evening-card');
  await expect(card).toContainText('North gate');
  await expect(card).toContainText('Edited by you · 5:34 PM PT');
  await page.getByTestId('evening-source').click();
  await expect(card).toContainText('Start: Ticketmaster · Checked 5:18 PM PT');

  // Left open on the phone, the ticket moves on by itself.
  await page.clock.fastForward('43:00');
  await expect(page.getByTestId('show-stub')).toContainText('Doors open');
});

test('a photo that will not load leaves the yellow ticket', async ({ page }) => {
  await open(page, show(EVENING), THAT_EVENING, {}, 'broken');
  await expect(page.getByTestId('show-hero-stage')).toHaveCount(0);
  await expect(page.getByTestId('show-stub')).toContainText('42m');
});

test('offline on the night: the saved seat, no button that cannot open', async ({ page }) => {
  await open(page, show(EVENING), THAT_EVENING);
  await goOffline(page);
  await expect(page.getByTestId('offline-strip')).toContainText('Offline · Plan saved at 5:48 PM PT');
  await expect(page.getByTestId('show-stub')).toContainText('Saved seat');
  await expect(page.getByTestId('action-open-tickets')).toHaveCount(0);
  await expect(page.getByTestId('evening-card')).toContainText('North gate');
});

test('back online within seconds: the entrance somebody changed meanwhile', async ({ page }) => {
  let detail = show(EVENING);
  await open(page, detail, THAT_EVENING, { 'shows.detail': () => detail });
  await expect(page.getByTestId('evening-card')).toContainText('North gate');
  await goOffline(page);
  await expect(page.getByTestId('offline-strip')).toBeVisible();
  detail = show({ ...EVENING, plan: { ...EVENING.plan, entrance: 'South gate' } });
  let down = true;
  await page.route('**/api/trpc/**shows.detail**', (route) => (down ? route.abort() : route.fallback()));
  await goOffline(page, false);
  await expect(page.getByTestId('offline-strip')).toContainText('Plan saved at 5:48 PM PT · Checking for changes');
  down = false;
  await page.clock.runFor(20_000);
  await expect(page.getByTestId('evening-card')).toContainText('South gate');
  await expect(page.getByTestId('offline-strip')).toHaveCount(0);
});

test('doors and entry: a mistake is named, a refusal keeps what was typed, and it saves', async ({ page }) => {
  const saves: Record<string, unknown>[] = [];
  let refuse = true;
  let detail = show({ listing: null, clock: { ...CLOCK, start: null, startsAt: null } });
  await open(page, detail, THAT_EVENING, { 'shows.detail': () => detail });
  await page.route('**/api/trpc/shows.setPlan**', async (route) => {
    const body = route.request().postDataJSON() as Record<string, { json: Record<string, unknown> }>;
    saves.push((body['0'] ?? (body as never as { json: never })).json);
    if (refuse) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify([{ error: { json: { message: 'No', code: -32600, data: { code: 'BAD_REQUEST', httpStatus: 400 } } } }]),
      });
      return;
    }
    detail = show(EVENING);
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify([{ result: { data: { json: EVENING } } }]),
    });
  });

  await expect(page.getByTestId('evening-card')).toContainText('Entry details pending');
  await page.getByTestId('add-plan').click();
  await page.getByTestId('plan-doors').fill('soon');
  await page.getByTestId('plan-save').click();
  await expect(page.getByText('Write a time like 6:30 PM.')).toBeVisible();
  await page.getByTestId('plan-doors').fill('630pm');
  await page.getByTestId('plan-start').fill('11:00');
  await expect(page.getByText('11 PM', { exact: true })).toBeVisible();
  await page.getByTestId('plan-start').fill('7');
  await page.getByTestId('plan-entrance').fill('North gate');
  await expect(page.getByTestId('plan-start')).toHaveValue('7 PM');
  await page.getByTestId('plan-save').click();
  await expect.poll(() => saves.length).toBe(1);
  await expect(page.getByTestId('plan-entrance')).toHaveValue('North gate');
  await expect(page.getByTestId('plan-save')).toBeEnabled();

  refuse = false;
  await page.getByTestId('plan-save').click();
  await expect(page.getByTestId('evening-card')).toContainText('6:30 PM PT');
  await expect.poll(() => saves.length).toBe(2);
  expect(saves[1]).toEqual({ showId: 'golden-hour', forDate: '2027-02-20', start: '19:00', doors: '18:30', ends: null, entrance: 'North gate', entryNotes: null });
});

test('afterwards: the note, the songs and the visit', async ({ page }) => {
  await open(page, past(), DAYS_AFTER);
  await expect(page.getByTestId('show-stub')).toHaveCount(0);
  await expect(page.getByTestId('show-status')).toHaveText('Attended');
  await expect(page.getByTestId('visit-card')).toContainText('$120.00');
  await expect(page.getByTestId('setlist-preview')).toContainText('1. Southbound');
  await page.getByText('See all songs').click();
  await expect(page.getByRole('tab', { name: 'Setlist' })).toHaveAttribute('aria-selected', 'true');
});

/** Answers a save, and lets `handle` refuse it by returning false. */
async function onSave(page: Page, procedure: string, handle: (input: Record<string, unknown>) => unknown): Promise<void> {
  await page.route(`**/api/trpc/${procedure}**`, async (route) => {
    const body = route.request().postDataJSON() as Record<string, { json: Record<string, unknown> }>;
    const answer = handle((body['0'] ?? (body as never as { json: never })).json);
    await route.fulfill(
      answer === false
        ? {
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify([{ error: { json: { message: 'No', code: -32600, data: { code: 'BAD_REQUEST', httpStatus: 400 } } } }]),
          }
        : { contentType: 'application/json', body: JSON.stringify([{ result: { data: { json: answer } } }]) },
    );
  });
}

test('attendance: a refusal changes nothing, and a missed show asks for no memory', async ({ page }) => {
  let detail: ReturnType<typeof past> & { memoryIds?: string[] } = past();
  let refuse = true;
  await open(page, detail, DAYS_AFTER, { 'shows.detail': () => detail });
  await onSave(page, 'shows.setAttendance', (input) => {
    if (refuse) return false;
    expect(input).toEqual({ showId: 'golden-hour', attendance: 'missed' });
    detail = { ...past(), attendance: 'missed' } as typeof detail;
    return { id: 'golden-hour', state: 'past', attendance: 'missed' };
  });
  await page.getByTestId('attendance-change').click();
  await expect(page.getByTestId('attendance-attended')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('attendance-missed').click();
  await expect(page.getByTestId('attendance-sheet').getByRole('alert')).toBeVisible();
  await expect(page.getByTestId('show-status')).toHaveText('Attended');

  refuse = false;
  await page.getByTestId('attendance-missed').click();
  await expect(page.getByTestId('show-status')).toHaveText('Missed');
  await expect(page.getByTestId('after-card')).toContainText('Missed');
  await expect(page.getByTestId('add-memory')).toHaveCount(0);
});

test('a memory goes below the note, and a refusal keeps what was typed', async ({ page }) => {
  let detail: ReturnType<typeof past> & { memoryIds?: string[] } = past();
  const sent: unknown[] = [];
  await open(page, detail, DAYS_AFTER, { 'shows.detail': () => detail });
  await onSave(page, 'shows.addMemory', (input) => {
    sent.push(input);
    if (sent.length === 1) return false;
    const notes = `Best encore in years.\n\n${String(input.text)}`;
    detail = { ...past(), notes, memoryIds: [String(input.id)] };
    return { id: 'golden-hour', notes, memoryIds: [String(input.id)] };
  });
  await page.getByTestId('add-memory').click();
  await expect(page.getByTestId('memory-original')).toContainText('Best encore in years.');
  await page.getByTestId('memory-save').click();
  await expect(page.getByText('Add a photo or a note.')).toBeVisible();

  await page.getByTestId('memory-text').fill('She knew every word.');
  await page.getByTestId('memory-save').click();
  await expect(page.getByTestId('memory-form').getByRole('alert')).toBeVisible();
  await expect(page.getByTestId('memory-text')).toHaveValue('She knew every word.');
  await expect(page.getByTestId('memory-original')).not.toContainText('She knew');

  await page.getByTestId('memory-save').click();
  await expect(page.getByTestId('after-card')).toContainText('She knew every word.');
  await expect.poll(() => sent[1]).toEqual({ showId: 'golden-hour', id: expect.any(String), text: 'She knew every word.' });
  // The same memory, tried again.
  expect(sent[1]).toEqual(sent[0]);
});

const past = () =>
  show({
    state: 'past',
    notes: 'Best encore in years.',
    setlists: { 'p-gh': { sections: [{ kind: 'set', songs: ['Southbound', 'First Light', 'Coastline'].map((title) => ({ title })) }] } },
  });

const SCENES: [name: string, detail: ReturnType<typeof show>, at: string, offline?: boolean][] = [
  ['paid', show(), WEEK_BEFORE],
  ['night', show(EVENING), THAT_EVENING],
  ['noart', show({ ...EVENING, showPerformers: noPhoto }), THAT_EVENING],
  ['offline', show(EVENING), THAT_EVENING, true],
  ['sparse', show({ seat: null, ticketUrl: null, listing: null, notes: null, kind: 'comedy', showPerformers: noPhoto, clock: { ...CLOCK, start: null, startsAt: null } }), THAT_EVENING],
  ['watch', show({ state: 'watching', seat: null, pricePaid: null, notes: null }), WEEK_BEFORE],
  ['past', past(), DAYS_AFTER],
  ['missed', show({ ...past(), attendance: 'missed' }), DAYS_AFTER],
  ['memory', past(), DAYS_AFTER],
  ['cancelled', show({ ticketStatus: 'cancelled' }), WEEK_BEFORE],
];
const FRAMES = { phone: [390, 844], ipad: [834, 1194], 'ipad-wide': [1194, 834] } as const;

test.describe('captures', () => {
  test.skip(!SHOT_DIR, 'set SHOT_DIR to capture');
  for (const [frame, [width, height]] of Object.entries(FRAMES)) {
    for (const [name, detail, at, offline] of SCENES) {
      test(`${frame} ${name}`, async ({ page }) => {
        mkdirSync(SHOT_DIR!, { recursive: true });
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme: 'dark' });
        await open(page, detail, at);
        if (offline) await goOffline(page);
        if (name === 'memory') await page.getByTestId('add-memory').click();
        await page.waitForTimeout(900);
        await page.screenshot({ path: `${SHOT_DIR}/${frame}-${name}.png` });
      });
    }
  }
});
