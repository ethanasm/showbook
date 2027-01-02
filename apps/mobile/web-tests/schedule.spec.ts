import { expect, test, type Page } from '@playwright/test';
import { UPCOMING_ID, UPCOMING_SHOW, stubShowDetail } from './show-detail-fixtures';

// A changed schedule, its refund and delivery reminders, the private calendar
// and the resale page. The server is stubbed: what it says about a change is
// tested in packages/api (schedule.integration.test.ts) and, with a real
// server, in apps/web/journeys/schedule.journey.ts.
//
// Set SCHEDULE_SHOTS=<dir> to also write captures.

const QUIET = {
  status: null, startTime: '20:00', change: null, conflict: null, refund: null,
  delivery: { date: null as string | null, label: 'Waiting for delivery?', lastDay: '2099-02-27' as string | null },
  hasPhone: true, calendar: { label: 'Check conflicts or subscribe' },
};
const CONFLICT = { showId: 'show-theatre', title: 'Overlaps with Jeff Arcuri', detail: 'Sat, Feb 27, 2027 · 8 PM PT · The Masonic' };
const CHANGE = {
  id: 'change-1', kind: 'moved', title: 'Schedule changed', detail: 'Your tickets and private notes stay with this show.',
  previously: 'Sat, Feb 6, 2027 · 8 PM PT', now: 'Sat, Feb 27, 2027 · 8 PM PT' as string | null, directionsUrl: null as string | null,
  checked: 'Official seller · Checked today at 2:15 PM PT', passRestored: false, passUsedSince: false, canAcknowledge: true,
};
const REFUND = {
  deadline: null as string | null, detail: 'The seller has not provided a deadline. Check the current terms.',
  url: 'https://www.ticketmaster.com/refund', reminder: false, canRemind: false,
};
const SCENES = {
  moved: { ...QUIET, status: 'rescheduled', change: CHANGE, conflict: CONFLICT, refund: REFUND },
  room: {
    ...QUIET, status: 'rescheduled', refund: REFUND,
    change: {
      ...CHANGE, kind: 'venue', previously: 'Fox Theater', now: 'Paramount Theatre · Oakland',
      directionsUrl: 'https://www.google.com/maps/search/?api=1&query=Paramount%20Theatre%2C%20Oakland',
    },
  },
  postponed: {
    ...QUIET, status: 'postponed', delivery: null,
    change: { ...CHANGE, kind: 'postponed', title: 'Date postponed', detail: 'No new date yet. Reminders are paused.', now: 'Date pending', canAcknowledge: false },
    refund: { ...REFUND, deadline: 'Request by Jan 21 · 5 PM PT', detail: '2027 · Ask the seller for it yourself. Eligibility depends on their terms.', canRemind: true },
  },
  cancelled: {
    ...QUIET, status: 'cancelled', delivery: null, refund: REFUND,
    change: {
      ...CHANGE, kind: 'cancelled', title: 'Show cancelled', now: null, passRestored: true, canAcknowledge: false,
      detail: 'The issuer confirmed this cancellation. Your original purchase stays in your logbook.',
    },
  },
};
const SHOW = {
  ...UPCOMING_SHOW, date: '2027-02-27', tourName: null, seat: 'Balcony D · 101–102', ticketUrl: 'https://www.ticketmaster.com/event/1',
  venue: { ...UPCOMING_SHOW.venue, name: 'Fox Theater', city: 'Oakland' },
  clock: {
    zone: 'PT', start: '20:00', doors: null, ends: null, dayStartsAt: '2027-02-27T08:00:00.000Z', doorsAt: null,
    startsAt: '2027-02-28T04:00:00.000Z', endsAt: null, overAt: '2027-02-28T12:00:00.000Z',
  },
  showPerformers: [{ role: 'headliner', sortOrder: 0, characterName: null, performer: { id: 'p', name: 'Big Thief', imageUrl: null } }],
};
const FEED = 'https://showbook.test/api/calendar/abcdefghijklmnopqrstuvwx.ics';

interface World {
  schedule?: object;
  calendar?: { tier: string; url: string | null; show: object | null } | null;
  /** Procedures whose next call fails. */
  failing?: string[];
  /** Nobody answers what changed. */
  down?: boolean;
}

async function start(page: Page, world: World, theme = 'dark') {
  const writes: { path: string; input: Record<string, unknown> }[] = [];
  await page.addInitScript((t) => localStorage.setItem('secureStore::showbook.theme.preference', t), theme);
  if (process.env.SCHEDULE_SHOTS) {
    // React Native's web build writes `font-family: Figtree 800` without the
    // quotes a name ending in a number needs, so captures fall back to Arial.
    await page.addInitScript(() => {
      const insert = CSSStyleSheet.prototype.insertRule;
      CSSStyleSheet.prototype.insertRule = function (rule, index) {
        return insert.call(this, rule.replace(/font-family:\s*(Figtree \d+)/g, 'font-family:"$1"'), index);
      };
    });
  }
  await stubShowDetail(page, (path, input) => {
    if (path === 'shows.detail') return SHOW;
    if (path === 'schedule.forShow') return world.down ? new Error('No answer') : (world.schedule ?? null);
    if (path === 'schedule.calendar') return world.calendar ?? null;
    if (!path.startsWith('schedule.')) return undefined;
    const failing = world.failing?.indexOf(path) ?? -1;
    if (failing >= 0) {
      world.failing!.splice(failing, 1);
      return new Error('The server is having trouble. Try again.');
    }
    writes.push({ path, input });
    const schedule = world.schedule as typeof QUIET;
    if (path === 'schedule.acknowledge') world.schedule = QUIET;
    if (path === 'schedule.setRefundReminder') {
      world.schedule = { ...SCENES.postponed, refund: { ...SCENES.postponed.refund, reminder: input.on }, hasPhone: schedule.hasPhone };
    }
    if (path === 'schedule.setDeliveryReminder') {
      world.schedule = { ...QUIET, delivery: { ...QUIET.delivery, date: input.date, label: input.date ? 'Check delivery · Sun, Feb 14' : QUIET.delivery.label } };
    }
    if (path === 'schedule.subscribe') {
      world.calendar = { ...world.calendar!, url: FEED };
      return { url: FEED };
    }
    if (path === 'schedule.revoke') world.calendar = { ...world.calendar!, url: null };
    return null;
  });
  return writes;
}

const shoot = async (page: Page, name: string) => {
  if (!process.env.SCHEDULE_SHOTS) return;
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  // A sheet or a dialog is still sliding in.
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${process.env.SCHEDULE_SHOTS}/${name}.png` });
};
const noSideScroll = async (page: Page) =>
  expect(
    await page.getByTestId(/^(schedule-change|refund-card|private-calendar)$/).evaluateAll((cards) =>
      cards.flatMap((card) => [card, ...card.querySelectorAll('*')]).filter((el) => el.getBoundingClientRect().right > innerWidth + 1).length,
    ),
  ).toBe(0);

const SIZES = [['phone', 390, 844], ['small-phone', 320, 640], ['ipad', 820, 1180], ['wide-ipad', 1194, 834]] as const;

for (const [size, width, height] of SIZES) {
  test.describe(size, () => {
    test.use({ viewport: { width, height } });

    for (const [name, schedule] of Object.entries(SCENES)) {
      test(`${name}: says what changed`, async ({ page }) => {
        await start(page, { schedule });
        await page.goto(`/show/${UPCOMING_ID}`);
        const card = page.getByTestId('schedule-change');
        await expect(card).toContainText(schedule.change.title);
        await expect(card).toContainText(schedule.change.previously);
        const tag = { rescheduled: 'Rescheduled', postponed: 'Postponed', cancelled: 'Cancelled' }[schedule.status]!;
        await expect(page.getByTestId('show-status')).toHaveText(tag);
        // Beside the change on a wide screen, below it on a phone.
        const [change, ticket] = [(await card.boundingBox())!, (await page.getByTestId('ticket-card').boundingBox())!];
        if (width > 900) expect(ticket.x).toBeGreaterThan(change.x + change.width);
        else expect(ticket.y).toBeGreaterThan(change.y + change.height);
        await expect(card.getByText('Got it')).toHaveCount(schedule.change.canAcknowledge ? 1 : 0);
        await expect(page.getByTestId('refund-card')).toContainText('Refund information');
        await noSideScroll(page);
        await card.scrollIntoViewIfNeeded();
        await shoot(page, `${size}-${name}`);
      });
    }

    test('the private calendar and the resale page', async ({ page }) => {
      const show = { id: UPCOMING_ID, title: 'Golden Hour', line: 'Sat, Feb 20, 2027 · 7 PM PT', conflict: null };
      await start(page, { schedule: QUIET, calendar: { tier: 'pro', url: null, show } }, size === 'phone' ? 'light' : 'dark');
      await page.goto(`/show/${UPCOMING_ID}/calendar`);
      await expect(page.getByRole('button', { name: 'Subscribe privately' })).toBeVisible();
      await noSideScroll(page);
      await shoot(page, `${size}-calendar`);
      await page.goto(`/show/${UPCOMING_ID}/resale`);
      await expect(page.getByText('Big Thief')).toBeVisible();
      for (const name of ['StubHub', 'TickPick', 'SeatGeek', 'Vivid Seats']) await expect(page.getByRole('link', { name })).toBeVisible();
      await shoot(page, `${size}-resale`);
    });
  });
}

test('back online: a cancellation takes the place of the move, once it can be read', async ({ page }) => {
  const world: World = { schedule: SCENES.moved };
  await page.clock.install();
  await start(page, world);
  await page.goto(`/show/${UPCOMING_ID}`);
  const card = page.getByTestId('schedule-change');
  await expect(card).toContainText('Overlaps with Jeff Arcuri');
  const connection = (on: boolean) =>
    page.evaluate((online) => {
      Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
      (navigator as Navigator & { connection?: EventTarget }).connection?.dispatchEvent(new Event('change'));
      window.dispatchEvent(new Event(online ? 'online' : 'offline'));
    }, on);
  await connection(false);
  await expect(page.getByTestId('offline-strip')).toContainText('Offline');
  Object.assign(world, { schedule: SCENES.cancelled, down: true });
  await connection(true);
  // The show itself can be read, what changed about it can't.
  await expect(page.getByTestId('offline-strip')).toContainText('Checking for changes');
  await page.clock.runFor(20_000);
  await expect(page.getByTestId('offline-strip')).toContainText('Checking for changes');
  await expect(card).toContainText('Schedule changed');
  world.down = false;
  await page.clock.runFor(30_000);
  await expect(card).toContainText('Show cancelled');
  await expect(card).not.toContainText('Overlaps');
  await expect(page.getByTestId('show-status')).toHaveText('Cancelled');
  await expect(page.getByTestId('offline-strip')).toHaveCount(0);
});

test('a pass given back and used since is not offered again', async ({ page }) => {
  const change = { ...SCENES.cancelled.change, passRestored: false, passUsedSince: true };
  await start(page, { schedule: { ...SCENES.cancelled, change } });
  await page.goto(`/show/${UPCOMING_ID}`);
  const card = page.getByTestId('schedule-change');
  await expect(card).toContainText('Your free pass came back, and you have used it for another performance.');
  await expect(card).not.toContainText('You can use it');
  await shoot(page, 'phone-pass-used');
});

test('a save that fails says so and can be tried again', async ({ page }) => {
  const world: World = { schedule: SCENES.moved, failing: ['schedule.acknowledge'] };
  const writes = await start(page, world);
  await page.goto(`/show/${UPCOMING_ID}`);
  const gotIt = page.getByRole('button', { name: 'Got it' });
  await gotIt.click();
  await expect(page.getByText('The server is having trouble. Try again.')).toBeVisible();
  await expect(gotIt).toBeEnabled();
  expect(writes).toHaveLength(0);
  await gotIt.click();
  await expect(page.getByTestId('schedule-change')).toHaveCount(0);
  expect(writes).toEqual([{ path: 'schedule.acknowledge', input: { showId: UPCOMING_ID, changeId: 'change-1' } }]);
});

test('reminders: the refund switch, and a delivery day typed, kept through a failure and removed', async ({ page }) => {
  const world: World = { schedule: { ...SCENES.postponed, hasPhone: false }, failing: ['schedule.setDeliveryReminder'] };
  const writes = await start(page, world);
  await page.goto(`/show/${UPCOMING_ID}`);
  await page.getByRole('button', { name: 'Remind me a day before' }).click();
  await expect(page.getByRole('button', { name: 'Reminder set · the day before' })).toBeVisible();
  await expect(page.getByText(/Reminders go to the Showbook iPhone app/)).toBeVisible();

  world.schedule = QUIET;
  await page.reload();
  await page.getByRole('button', { name: 'Waiting for delivery?' }).click();
  const field = page.getByTestId('delivery-date');
  const save = page.getByRole('button', { name: 'Save reminder' });
  await expect(save).toBeDisabled();
  await field.fill('2099-12-31');
  await expect(page.getByText('Pick a day from tomorrow to the day of the show.')).toBeVisible();
  await field.fill('2099-02-14');
  await shoot(page, 'phone-delivery');
  await save.click();
  await expect(page.getByRole('alert').getByText('The server is having trouble. Try again.')).toBeVisible();
  await save.click();
  await page.getByRole('button', { name: /^Check delivery/ }).click();
  await page.getByRole('button', { name: 'Remove reminder' }).click();
  await expect(page.getByRole('button', { name: 'Waiting for delivery?' })).toBeVisible();
  expect(writes.slice(1).map((w) => w.input.date)).toEqual(['2099-02-14', null]);
});

test('subscribing and revoking, from Settings', async ({ page }) => {
  const world: World = { calendar: { tier: 'pro', url: null, show: null }, failing: ['schedule.subscribe'] };
  await start(page, world);
  await page.goto('/me');
  await page.getByTestId('me-calendar-row').click();
  const subscribe = page.getByRole('button', { name: 'Subscribe privately' });
  await subscribe.click();
  await expect(page.getByText('The server is having trouble. Try again.')).toBeVisible();
  // Chromium would ask about opening a calendar app and take no more clicks.
  await page.evaluate(() => void (window.open = () => null));
  await subscribe.click();
  await expect(page.getByText('Feed updated')).toBeVisible();
  await page.getByRole('button', { name: 'Revoke link' }).click();
  await expect(page.getByText('Revoke calendar link?')).toBeVisible();
  await shoot(page, 'phone-revoke');
  await page.getByRole('button', { name: 'Revoke link' }).last().click();
  await expect(subscribe).toBeVisible();
});

test('a plan without the calendar says what it takes', async ({ page }) => {
  await start(page, { calendar: { tier: 'none', url: null, show: null } });
  await page.goto('/integrations/calendar');
  await expect(page.getByText('Calendar sync needs Pro or a Show Pass.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'See options' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Subscribe privately' })).toHaveCount(0);
});

test('nothing of it shows while it is off', async ({ page }) => {
  await start(page, {});
  await page.goto(`/show/${UPCOMING_ID}`);
  await expect(page.getByTestId('ticket-card')).toBeVisible();
  await expect(page.getByText(/Private calendar|Waiting for delivery|Refund information/)).toHaveCount(0);
  await shoot(page, 'phone-off');
});
