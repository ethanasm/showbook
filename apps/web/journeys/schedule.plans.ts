import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { addDays, instantInZone } from '../../../packages/shared/src/utils/venue-time';
import { standInForApple } from './apple.mjs';
import { deliveryCheck, pushesFor, scheduleChanges, storedShows } from './observe.mjs';
import { PERSONAS } from './personas.mjs';
import { calendarEntry, call, listing, readSeller, signIn, ticketToListed } from './schedule-helpers';
import { runJob, setClock } from './stack.mjs';

const fan = PERSONAS.cancelled_user;
const today = new Date().toISOString().slice(0, 10);

test('04B a cancelled show gives the free pass back once', async ({ browser, baseURL, request }) => {
  const tag = randomUUID().slice(0, 8);
  const showId = await ticketToListed(request, fan, tag, addDays(today, 45));
  const page = await signIn(browser, baseURL!, fan);

  // Without a pass there is no feed, and the page says what it takes.
  await page.goto(`/shows/${showId}/calendar`);
  await expect(page.getByText('Calendar sync needs Pro or a Show Pass.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Subscribe privately' })).toHaveCount(0);

  await call(request, fan, 'pass.claim', { showId });
  await page.reload();
  await expect(page.getByText('Only this show is included.')).toBeVisible();
  const { url } = await call(request, fan, 'schedule.subscribe');
  expect(await (await fetch(url)).text()).toContain('STATUS:CONFIRMED');

  const cancelled = listing(tag, addDays(today, 45), 'cancelled');
  await readSeller(cancelled);
  await readSeller(cancelled);
  expect(await scheduleChanges(showId)).toMatchObject([{ kind: 'cancelled', restored: true }]);
  await page.goto(`/shows/${showId}`);
  await expect(page.getByTestId('schedule-change')).toContainText('Free pass restored');
  // The calendar app still learns that it is off.
  expect(await (await fetch(url)).text()).toContain('STATUS:CANCELLED');

  // Used for another show, and not given back a second time.
  const next = randomUUID();
  await call(request, fan, 'shows.create', {
    id: next, kind: 'concert', headliner: { name: `Next ${tag}` },
    venue: { name: `Theater ${tag}`, city: 'Oakland', country: 'US' }, date: addDays(today, 90), hasTickets: true,
  });
  await call(request, fan, 'pass.claim', { showId: next });
  await readSeller(cancelled);
  await page.goto(`/shows/${next}/calendar`);
  await expect(page.getByText('Only this show is included.')).toBeVisible();
  expect(await scheduleChanges(showId)).toHaveLength(1);
});

test('04B one of two tickets that look the same moves, and takes its pass along', async ({ browser, baseURL, request }) => {
  test.setTimeout(90_000);
  const mover = PERSONAS.moved_user;
  const tag = randomUUID().slice(0, 8);
  const day = addDays(today, 50);
  const later = addDays(today, 64);
  const at = (date: string, localTime: string, id: string, status?: string) => {
    const event = listing(tag, date, status);
    return { ...event, id: `${event.id}-${id}`, dates: { ...event.dates, start: { localDate: date, localTime } } };
  };
  const matinee = at(day, '14:00:00', 'matinee');
  const evening = await ticketToListed(request, mover, tag, day);
  const other = randomUUID();
  await call(request, mover, 'shows.create', {
    id: other, kind: 'concert', headliner: { name: `Mover ${tag}` }, seat: 'Balcony D 101',
    venue: { name: `Theater ${tag}`, city: 'Oakland', country: 'US' }, date: day, hasTickets: true,
  });
  await readSeller(listing(tag, day), matinee);

  // Nobody can tell them apart until a start is known.
  await call(request, mover, 'pass.claim', { showId: evening }, 400);
  await call(request, mover, 'pass.confirmStart', { showId: evening, time: '20:00' });
  await call(request, mover, 'pass.claim', { showId: evening });
  const { url } = await call(request, mover, 'schedule.subscribe');

  await call(request, mover, 'pass.confirmStart', { showId: other, time: '14:00' });
  const before = await calendarEntry(url, evening);
  expect(before.uid).toContain(evening);

  const check = addDays(today, 15);
  const phone = 'ab'.repeat(32);
  await call(request, mover, 'push.register', { installationId: randomUUID(), token: phone, sandbox: true });
  for (const _again of [1, 2]) await call(request, mover, 'schedule.setDeliveryReminder', { showId: evening, date: check });

  // A new start as well as a new date. Keeping the old typed time would be wrong.
  const next = listing(tag, later, 'rescheduled');
  next.dates.start.localTime = '21:30:00';
  for (const _again of [1, 2]) await readSeller(next, matinee);
  const dates = Object.fromEntries((await storedShows(mover)).map((s) => [s.id, s.date]));
  expect([dates[evening], dates[other]]).toEqual([later, day]);
  expect(await scheduleChanges(evening)).toMatchObject([{ kind: 'moved', from: day, to: later }]);
  expect(await scheduleChanges(other)).toEqual([]);

  // The pass stays with the one that moved, and so does the calendar.
  expect((await call(request, mover, 'pass.claim', { showId: evening })).showId).toBe(evening);
  await call(request, mover, 'pass.claim', { showId: other }, 409);
  const feed = (await (await fetch(url)).text()).replaceAll('\r\n ', '');
  expect(feed.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(feed).toContain(evening);
  const after = await calendarEntry(url, evening);
  expect(after.uid).toBe(before.uid);
  expect(after.sequence).toBeGreaterThan(before.sequence);
  const local = (date: string, time: string) =>
    instantInZone(date, time, 'America/Los_Angeles').toISOString().replace(/[-:]|\.\d+/g, '');
  expect(before.start).toBe(local(day, '20:00'));
  expect(after.start).toBe(local(later, '21:30'));
  const page = await signIn(browser, baseURL!, mover);
  const passList = await page.request.get('/api/trpc/pass.shows');
  expect(passList.status()).toBe(200);
  expect((await passList.json()).result.data.json).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: evening, start: expect.stringMatching(/^9:30 PM\b/) }),
    expect.objectContaining({ id: other, start: expect.stringMatching(/^2 PM\b/) }),
  ]));
  await page.goto(`/shows/${evening}`);
  await expect(page.getByTestId('schedule-change')).toContainText('Schedule changed');
  // The show-night page brings its own clock. Its start must agree with the calendar.
  const detail = await page.request.get('/api/trpc/shows.detail', {
    params: { input: JSON.stringify({ json: { showId: evening } }) },
  });
  expect(detail.status()).toBe(200);
  const show = (await detail.json()).result.data.json;
  expect(show.showTime).toBe('21:30');
  const hero = page.getByTestId('show-hero');
  const hasHero = (await hero.count()) > 0;
  if (hasHero || 'clock' in show) expect(show.clock).toMatchObject({ start: '21:30' });
  const header = hasHero ? hero : page.locator('.sd-ticket__meta');
  await expect(header.getByText(/9:30 PM/)).toBeVisible();
  await page.goto(`/shows/${other}`);
  await expect(page.getByTestId('schedule-change')).toHaveCount(0);

  // One change notice now and one delivery reminder later, even on a second job run.
  expect(await deliveryCheck(evening)).toBe(check);
  expect(await deliveryCheck(other)).toBeNull();
  const apple = standInForApple();
  await apple.listen();
  try {
    const sent = () => apple.received.filter((item) => item.token === phone);
    // In the daytime: quiet hours follow the browser's clock, and would hold the news back at night.
    const noon = new Date();
    noon.setUTCHours(18, 0, 0, 0);
    if (noon.getTime() < Date.now()) noon.setUTCDate(noon.getUTCDate() + 1);
    await setClock(`${noon.getTime() - Date.now()}ms`);
    for (const _again of [1, 2]) expect((await runJob('push/deliver')).state).toBe('completed');
    expect(await pushesFor(evening)).toMatchObject([{ kind: 'show_changed', status: 'done' }]);
    expect(sent()).toHaveLength(1);

    const due = instantInZone(check, '10:00', 'America/Los_Angeles');
    await setClock(`${due.getTime() - Date.now()}ms`);
    for (const _again of [1, 2]) expect((await runJob('push/deliver')).state).toBe('completed');
    expect(await pushesFor(evening)).toMatchObject([
      { kind: 'show_changed', status: 'done' },
      { kind: 'delivery_check', status: 'done' },
    ]);
    expect(sent()).toHaveLength(2);
    expect(await pushesFor(other)).toHaveLength(0);
  } finally {
    apple.close();
    await setClock('0');
  }
});
