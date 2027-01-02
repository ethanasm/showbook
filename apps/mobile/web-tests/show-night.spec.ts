import { mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { useRealDatabase } from './helpers/sqlite';
import { seedSession, stubTrpc } from './helpers/session';
// By path: loaded as `@showbook/shared` from a module, its names don't resolve.
import { mergePlan, type PlanValues } from '../../../packages/shared/src/utils/show-plan';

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
const EMAIL = {
  id: 'n1', savedAt: '2027-02-21T01:34:00.000Z',
  update: {
    headliner: 'Golden Hour', production_name: null, venue_name: 'Greek Theatre', venue_city: 'Berkeley', date: '2027-02-20', time: null,
    link: null, kind: 'info', instructions: ['Clear bags only', 'Curfew 11 PM'], doors: '18:30', entrance: 'North gate',
  },
};
const OUTDOORS = show({
  ...EVENING,
  clock: { ...EVENING.clock, ends: null, endsAt: null },
  plan: { ...EVENING.plan, ends: null, entryNotes: null },
  news: [EMAIL],
  venueInfo: {
    address: '2001 Gayley Rd',
    curfew: '23:00',
    rules: { text: 'Clear bags only', full: 'Clear bags only\nCurfew 11 PM', from: 'email', checkedAt: EMAIL.savedAt },
  },
});
Object.assign(OUTDOORS.venue, { outdoorSource: 'https://greek.test/about' });
const FORECAST = {
  line: '58° → 46°F · Light rain after 9 PM', validUntil: '2027-02-21T02:40:00.000Z', legalUrl: 'https://weatherkit.apple.com/legal-attribution.html',
};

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

test('a show on another stage is named by it, with who presents it beside it', async ({ page }) => {
  await open(page, show({ place: { name: 'Creativity Theater', address: '221 4th Street' } }), WEEK_BEFORE);
  const hero = page.getByTestId('show-hero');
  await expect(hero).toContainText('Creativity Theater · ');
  await expect(hero.getByTestId('show-presenter')).toHaveText(`Presented by ${show().venue.name}`);
  await expect(page.getByTestId('venue-row')).toContainText('Presenter');
  await shot(page, 'another-stage');
  await page.getByTestId('show-tab-media').first().click();
  await expect(page.getByText('Ticket stub').or(page.getByText('Live playlist')).first()).toBeVisible();
  await expect(page.getByText('Venue map')).toHaveCount(0);
  // A play has nothing else to promise on this platform, so the section goes.
  await open(page, show({ kind: 'theatre', place: { name: 'Creativity Theater', address: '221 4th Street' } }), WEEK_BEFORE);
  await page.getByTestId('show-tab-media').first().click();
  await expect(page.getByText('Photos', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('What shows up after the show')).toHaveCount(0);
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

test('the venue’s street, curfew and rules, and the weather only outdoors and online', async ({ page }) => {
  await open(page, OUTDOORS, THAT_EVENING, { 'shows.forecast': FORECAST });
  const card = page.getByTestId('evening-card');
  await expect(card).toContainText('2001 Gayley Rd · Berkeley');
  await expect(card).toContainText('11 PM PT');
  await expect(card).toContainText("Clear bags only. From the venue's email.");
  const forecast = page.getByTestId('forecast-card');
  await expect(forecast).toContainText('58° → 46°F · Light rain after 9 PM');
  await expect(forecast).toContainText('Apple Weather · Legal');
  await page.getByTestId('evening-source').click();
  await expect(card.getByTestId('venue-email')).toBeVisible();

  await goOffline(page);
  await expect(forecast).toHaveCount(0);
  await expect(card).toContainText('11 PM PT');
});

test('before leaving: the ticket is checked, and doors nobody knows are asked of the venue’s email', async ({ page }) => {
  const unknown = { ...EVENING, clock: { ...EVENING.clock, doors: null, doorsAt: null }, plan: null };
  await open(page, show({ ...unknown, takesVenueEmail: true }), THAT_EVENING);
  await expect(page.getByTestId('add-venue-email')).toContainText('For doors and entry instructions');
  await page.getByTestId('entry-row').click();
  await expect(page.getByTestId('entry-sheet')).toContainText('Open your official ticket while you’re online.');
  await expect(page.getByTestId('entry-open-tickets')).toBeVisible();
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
  await onSave(page, 'shows.setPlan', (input) => {
    saves.push(input);
    if (refuse) return false;
    detail = show(EVENING);
    return EVENING;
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
  expect(saves[1]).toEqual({ showId: 'golden-hour', forDate: '2027-02-20', start: '19:00', doors: '18:30', ends: null, entrance: 'North gate', entryNotes: null, was: { start: null, doors: null, ends: null, entrance: null, entryNotes: null } });
});

type Sent = PlanValues & { was?: PlanValues; forDate?: string };

type Answer = { status: number; answer: unknown };

/** Answer every call of one procedure. The app can send it in one request with others, in any place. */
async function answerSaves(
  page: Page,
  procedure: string,
  handle: (input: Record<string, unknown>) => Answer | 'no answer',
): Promise<void> {
  await page.route((url) => url.pathname.startsWith('/api/trpc/') && url.pathname.includes(procedure), async (route) => {
    const url = new URL(route.request().url());
    const names = url.pathname.split('/').pop()!.split(',');
    const body = route.request().postDataJSON() as Record<string, { json: Record<string, unknown> }>;
    const batch = url.searchParams.has('batch');
    const answers: Answer[] = [];
    for (const [n, name] of names.entries()) {
      const answer = name === procedure
        ? handle(batch ? body[n]!.json : (body as never as { json: Record<string, unknown> }).json)
        : { status: 200, answer: { result: { data: { json: null } } } };
      if (answer === 'no answer') return route.abort();
      answers.push(answer);
    }
    const same = answers.every(({ status }) => status === answers[0]!.status);
    await route.fulfill({
      status: same ? answers[0]!.status : 207,
      json: batch ? answers.map(({ answer }) => answer) : answers[0]!.answer,
    });
  });
}

/** A server that keeps the plan and merges saves as the real one does. */
async function planServer(page: Page) {
  const server = {
    plan: { ...PLAN, start: '19:00' } as PlanValues,
    saves: [] as (Sent)[],
    down: false,
    date: '2027-02-20',
    listed: false,
    detail: () => {
      const { start, doors, ends, ...entry } = server.plan;
      if (server.date !== '2027-02-20') {
        return show({ date: server.date, listing: null, clock: { ...CLOCK, start: null, startsAt: null }, plan: { doors, ends, ...entry, updatedAt: '2027-02-21T01:40:00.000Z' } });
      }
      const doorsAt = doors && `2027-02-21T0${Number(doors.slice(0, 2)) - 16}:${doors.slice(3)}:00.000Z`;
      return show({
        ...EVENING,
        listing: server.listed ? EVENING.listing : null,
        clock: { ...EVENING.clock, start, doors, doorsAt, ends },
        plan: { doors, ends, ...entry, updatedAt: '2027-02-21T01:40:00.000Z' },
      });
    },
  };
  await open(page, server.detail(), THAT_EVENING, { 'shows.detail': () => server.detail() });
  await answerSaves(page, 'shows.setPlan', (input) => {
    if (server.down) return 'no answer';
    const sent = input as unknown as Sent;
    server.saves.push(sent);
    const refusal = (message: string) => ({
      status: 409, answer: { error: { json: { message, code: -32009, data: { code: 'CONFLICT', httpStatus: 409 } } } },
    });
    if (sent.forDate !== server.date) return refusal('Moved.');
    const { values, conflicts } = mergePlan(server.plan, sent, sent.was);
    if (conflicts.length > 0) return refusal(`Changed elsewhere too: ${conflicts.join()}.`);
    server.plan = values;
    return { status: 200, answer: { result: { data: { json: EVENING } } } };
  });
  return server;
}

/** Lets the phone's clock run until its waiting saves have gone out. */
async function synced(page: Page, server: { saves: unknown[] }, count: number): Promise<void> {
  await expect
    .poll(async () => {
      await page.clock.runFor(5_000);
      return server.saves.length;
    }, { timeout: 15_000 })
    .toBe(count);
}

async function openPlan(page: Page): Promise<void> {
  await page.getByTestId('show-detail-more').click();
  await page.getByTestId('action-plan').click();
  await expect(page.getByTestId('plan-save')).toBeVisible();
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  const size = page.viewportSize()!;
  for (const [frame, [width, height]] of Object.entries({ phone: [390, 844], ipad: [834, 1194] })) {
    await page.setViewportSize({ width: width!, height: height! });
    await page.clock.runFor(600);
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${SHOT_DIR}/${frame}-${name}.png` });
  }
  await page.setViewportSize(size);
}

test('doors and entry: a note leaves a newer gate alone, and the same field asks', async ({ page }) => {
  const server = await planServer(page);
  await openPlan(page);
  // Somebody else moves the way in while the form is open.
  server.plan = { ...server.plan, doors: '18:00', entrance: 'South gate' };
  await page.getByTestId('plan-entryNotes').fill('Bring photo ID');
  await page.getByTestId('plan-save').click();
  const card = page.getByTestId('evening-card');
  await expect(card).toContainText('South gate');
  await expect(card).toContainText('Bring photo ID');
  expect(server.plan).toMatchObject({ doors: '18:00', entrance: 'South gate', entryNotes: 'Bring photo ID' });

  // The same field on both sides: nothing is stored and both are on screen.
  await openPlan(page);
  server.plan = { ...server.plan, entrance: 'East gate' };
  await page.getByTestId('plan-entrance').fill('West gate');
  await page.getByTestId('plan-save').click();
  const newer = page.getByTestId('plan-newer-entrance');
  await expect(newer).toContainText('Entrance changed elsewhere to East gate.');
  await expect(page.getByTestId('plan-entrance')).toHaveValue('West gate');
  expect(server.plan.entrance).toBe('East gate');
  await shot(page, 'plan-changed-elsewhere');
  await newer.getByRole('button').click();
  await expect(page.getByTestId('plan-entrance')).toHaveValue('East gate');
  await expect(newer).toHaveCount(0);

  // Saving again keeps theirs.
  await page.getByTestId('plan-entrance').fill('West gate');
  await page.getByTestId('plan-save').click();
  await expect(card).toContainText('West gate');
  await expect.poll(() => server.plan.entrance).toBe('West gate');
});

test('doors and entry: an offline save never undoes a newer change, and is not lost either', async ({ page }) => {
  await useRealDatabase(page);
  const server = await planServer(page);
  const card = page.getByTestId('evening-card');
  await goOffline(page);
  server.down = true;
  for (const [field, text] of [['entryNotes', 'Bring photo ID'], ['entrance', 'West gate']] as const) {
    await openPlan(page);
    await page.getByTestId(`plan-${field}`).fill(text);
    await page.getByTestId('plan-save').click();
    await expect(page.getByTestId('plan-save')).toHaveCount(0);
    await expect(card).toContainText(text);
  }
  await expect(card).toContainText('Bring photo ID');

  // Meanwhile the doors and the same entrance changed.
  server.plan = { ...server.plan, doors: '18:00', entrance: 'South gate' };
  server.down = false;
  await goOffline(page, false);
  await synced(page, server, 2);
  await expect(card).toContainText('South gate');
  await expect(card).toContainText('Bring photo ID');
  expect(server.plan).toMatchObject({ doors: '18:00', entrance: 'South gate', entryNotes: 'Bring photo ID' });

  // Opened again later, the refused one is back in the form, beside the newer value.
  await page.reload();
  await openPlan(page);
  await expect(page.getByTestId('plan-entrance')).toHaveValue('West gate');
  await expect(page.getByTestId('plan-doors')).toHaveValue('6 PM');
  await expect(page.getByTestId('plan-newer-entrance')).toContainText('South gate');
  await shot(page, 'plan-unsaved');
  await page.getByTestId('plan-save').click();
  await expect(card).toContainText('West gate');
  await expect.poll(() => server.plan).toMatchObject({ doors: '18:00', entrance: 'West gate' });

  // And gone once it is saved.
  await openPlan(page);
  await expect(page.getByTestId('plan-newer-entrance')).toHaveCount(0);
  await expect(page.getByText(/wasn.t saved/)).toHaveCount(0);
});

test('doors and entry: a refused save is not taken for saved while the page cannot be read again', async ({ page }) => {
  await useRealDatabase(page);
  const server = await planServer(page);
  const card = page.getByTestId('evening-card');
  await goOffline(page);
  server.down = true;
  await openPlan(page);
  await page.getByTestId('plan-entrance').fill('West gate');
  await page.getByTestId('plan-save').click();
  await expect(page.getByTestId('plan-save')).toHaveCount(0);
  await expect(card).toContainText('West gate');

  server.plan = { ...server.plan, entrance: 'South gate' };
  server.down = false;
  let unread = true;
  await page.route('**/api/trpc/**shows.detail**', (route) => (unread ? route.abort() : route.fallback()));
  await goOffline(page, false);
  await synced(page, server, 1);
  // The phone's own copy still says West gate, as if it had been saved.
  await openPlan(page);
  await expect(page.getByText(/haven't been saved yet/)).toBeVisible();
  unread = false;
  await page.getByTestId('plan-save').click();
  await expect(page.getByTestId('plan-newer-entrance')).toContainText('South gate');
  await page.getByTestId('plan-save').click();
  await expect.poll(() => server.plan.entrance).toBe('West gate');
});

test('doors and entry: a time typed for a day the show has left is asked about', async ({ page }) => {
  const server = await planServer(page);
  await openPlan(page);
  server.date = '2027-02-26';
  server.plan = { ...server.plan, start: null, doors: null, ends: null };
  await page.getByTestId('plan-doors').fill('6:15 PM');
  await page.getByTestId('plan-save').click();
  await expect(page.getByText("The show's date changed. Check the times, then save again.")).toBeVisible();
  await expect(page.getByTestId('plan-doors')).toHaveValue('6:15 PM');
  await expect(page.getByTestId('plan-ends')).toHaveValue('');
  await expect(page.getByTestId('plan-newer-doors')).toHaveCount(0);
  await page.getByTestId('plan-save').click();
  await expect(page.getByTestId('plan-save')).toHaveCount(0);
  expect(server.plan).toMatchObject({ doors: '18:15', ends: null, entrance: 'North gate' });
  expect(server.saves.at(-1)).toMatchObject({ forDate: '2027-02-26' });
});

test('doors and entry: a start typed before the show was listed is no longer in the way', async ({ page }) => {
  const server = await planServer(page);
  await openPlan(page);
  await page.getByTestId('plan-start').fill('7:45 PM');
  // The seller lists it meanwhile, with later doors and a later start.
  server.listed = true;
  server.plan = { ...server.plan, start: '21:00', doors: '20:00' };
  await page.getByTestId('plan-save').click();
  await expect(page.getByTestId('plan-start')).toHaveCount(0);
  await expect(page.getByTestId('plan-doors')).toHaveValue('8 PM');
  await expect(page.getByText(/Doors open before/)).toHaveCount(0);
  await page.getByTestId('plan-entryNotes').fill('Bring photo ID');
  await page.getByTestId('plan-save').click();
  await expect(page.getByTestId('plan-save')).toHaveCount(0);
  expect(server.plan).toMatchObject({ start: '21:00', doors: '20:00', entryNotes: 'Bring photo ID' });
});

test('a ticket: a count that cannot be saved is named and kept, and the next one is sent once', async ({ page }) => {
  let detail = show();
  const saves: { ticketCount: number }[] = [];
  await open(page, detail, WEEK_BEFORE, { 'shows.detail': () => detail });
  await onSave(page, 'shows.updateState', (input) => {
    saves.push(input as { ticketCount: number });
    detail = show({ ticketCount: saves.at(-1)!.ticketCount });
    return {};
  });
  await page.getByTestId('edit-ticket').click();
  const count = page.getByTestId('mark-ticketed-count-input');
  for (const [typed, problem] of [
    ['0', 'Tickets must be at least 1.'],
    ['1000', 'Tickets must be 999 or fewer.'],
    ['2.5', 'Tickets must be a whole number.'],
  ] as const) {
    await count.fill(typed);
    await page.getByTestId('mark-ticketed-confirm').click();
    await expect(page.getByRole('alert').filter({ hasText: problem })).toBeVisible();
    await expect(count).toHaveValue(typed);
  }
  await shot(page, 'ticket-count');
  await expect(page.getByText('Ticket saved')).toHaveCount(0);
  expect(saves).toEqual([]);
  await count.fill('3');
  await expect(page.getByText('Tickets must be a whole number.')).toHaveCount(0);
  await page.getByTestId('mark-ticketed-confirm').click();
  await expect(page.getByText('Ticket saved')).toBeVisible();
  expect(saves.map((s) => s.ticketCount)).toEqual([3]);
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
  await answerSaves(page, procedure, (input) => {
    const answer = handle(input);
    return answer === false
      ? { status: 400, answer: { error: { json: { message: 'No', code: -32600, data: { code: 'BAD_REQUEST', httpStatus: 400 } } } } }
      : { status: 200, answer: { result: { data: { json: answer } } } };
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

test('a wrong cancellation can be taken back once the show is over', async ({ page }) => {
  let detail = { ...past(), ticketStatus: 'cancelled' } as unknown as ReturnType<typeof past>;
  await open(page, detail, DAYS_AFTER, { 'shows.detail': () => detail });
  await onSave(page, 'shows.setTicketStatus', (input) => {
    expect(input).toEqual({ showId: 'golden-hour', status: null });
    detail = past();
    return { id: 'golden-hour', ticketStatus: null };
  });
  await expect(page.getByTestId('show-status')).toHaveText('Cancelled');
  await page.getByTestId('show-detail-more').click();
  await expect(page.getByTestId('action-mark-sold-out')).toHaveCount(0);
  await expect(page.getByTestId('action-mark-cancelled')).toContainText('Clear cancelled');
  await page.getByTestId('action-mark-cancelled').click();
  await expect(page.getByTestId('show-status')).toHaveText('Attended');
  await expect(page.getByTestId('attendance-change')).toBeVisible();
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
  ['outdoors', OUTDOORS, THAT_EVENING],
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
        await open(page, detail, at, { 'shows.forecast': FORECAST });
        if (offline) await goOffline(page);
        if (name === 'memory') await page.getByTestId('add-memory').click();
        await page.waitForTimeout(900);
        await page.screenshot({ path: `${SHOT_DIR}/${frame}-${name}.png` });
      });
    }
  }
});
