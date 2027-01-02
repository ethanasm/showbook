import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { addDays, instantInZone } from '../../../packages/shared/src/utils/venue-time';
import { deliveryCheck, scheduleChanges, storedShows } from './observe.mjs';
import { PERSONAS } from './personas.mjs';
import { calendarEntry, call, listing, readSeller, signIn, ticketToListed } from './schedule-helpers';
import { deliverEmail, modelAnswers, setFault } from './stack.mjs';

/**
 * 04B: the seller moves, postpones and cancels a show somebody has a ticket
 * to. What they saved stays, each change is told once, and their calendar app
 * sees the same entry change.
 */

const fan = PERSONAS.pro_user;
const today = new Date().toISOString().slice(0, 10);
const first = addDays(today, 60);
const second = addDays(today, 81);
const written = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });

// Ten nightly reads, each of every venue the other stories follow.
test.setTimeout(90_000);
test.afterEach(async () => {
  modelAnswers(null);
  await setFault('none', '');
});

const change = (page: Page): Locator => page.getByTestId('schedule-change');

/** 8 PM in Oakland on a day, the way a calendar file has it. */
const at8 = (date: string) => instantInZone(date, '20:00', 'America/Los_Angeles').toISOString().replace(/[-:]|\.\d+/g, '');

test('04B a moved, postponed and cancelled show keeps its ticket and says so once', async ({ browser, baseURL, request }) => {
  const tag = randomUUID().slice(0, 8);
  const showId = await ticketToListed(request, fan, tag, first);
  const notes = `Meet at the fountain ${tag}`;
  await call(request, fan, 'shows.setNotes', { showId, notes });
  const other = randomUUID();
  await call(request, fan, 'shows.create', {
    id: other, kind: 'comedy', headliner: { name: `Comic ${tag}` },
    venue: { name: `Cellar ${tag}`, city: 'San Francisco', country: 'US' }, date: second, hasTickets: true,
  });
  const stored = async () => (await storedShows(fan)).filter((s) => s.headliner === `Mover ${tag}`);
  const mine = { id: showId, state: 'ticketed', seat: 'Balcony D 101', price_paid: '88.00', ticket_count: 2, notes };
  expect(await stored()).toMatchObject([{ ...mine, date: first }]);

  let page = await signIn(browser, baseURL!, fan);
  await page.goto(`/shows/${showId}`);
  await expect(page.getByRole('link', { name: /Private calendar/ })).toBeVisible();
  await expect(change(page)).toHaveCount(0);

  // A day to check on the delivery. The first try is lost on the way there,
  // and the second one's answer on the way back.
  const check = addDays(today, 30);
  await page.getByRole('button', { name: 'Waiting for delivery?' }).click();
  const popup = page.getByRole('dialog', { name: 'Ticket delivery' });
  await popup.getByLabel('Check on').fill(check);
  await setFault('reject', 'schedule.setDeliveryReminder');
  await popup.getByRole('button', { name: 'Save reminder' }).click();
  await expect(page.locator('[data-sonner-toast]').first()).toBeVisible();
  expect(await deliveryCheck(showId)).toBeNull();
  await expect(popup.getByLabel('Check on'), 'what was typed is still there').toHaveValue(check);
  await setFault('drop-ack', 'schedule.setDeliveryReminder');
  await popup.getByRole('button', { name: 'Save reminder' }).click();
  await expect.poll(() => deliveryCheck(showId)).toBe(check);
  await expect(popup.getByRole('button', { name: 'Save reminder' })).toBeEnabled();
  await popup.getByRole('button', { name: 'Save reminder' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Check delivery · / })).toBeVisible();

  // The private address, and what a calendar app reads there.
  await page.getByRole('link', { name: /Private calendar/ }).click();
  await page.getByRole('button', { name: 'Subscribe privately' }).click();
  await expect(page.getByText('Feed updated')).toBeVisible();
  const { url } = await call(request, fan, 'schedule.subscribe');
  const before = await calendarEntry(url, showId);
  expect(before.start).toBe(at8(first));

  // Somebody else in the house is editing it meanwhile.
  const editing = await signIn(browser, baseURL!, fan);
  await editing.goto(`/add?editId=${showId}`);
  await expect(editing.getByLabel('Date', { exact: true })).toHaveValue(first);

  // The seller moves it, and is read again the night after.
  await readSeller(listing(tag, second, 'rescheduled'));
  await readSeller(listing(tag, second, 'rescheduled'));
  expect(await stored()).toMatchObject([{ ...mine, date: second }]);
  expect(await scheduleChanges(showId)).toEqual([{ kind: 'moved', from: first, to: second, source: 'seller', restored: false, seen: false }]);

  // Correcting the seat in the form from before doesn't put the old date back.
  mine.seat = 'Balcony D 102';
  await editing.getByRole('button', { name: /^More details/ }).click();
  await editing.getByLabel('Seat').fill(mine.seat);
  await editing.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(stored).toMatchObject([{ ...mine, date: second }]);
  expect(await scheduleChanges(showId)).toHaveLength(1);

  // Another browser: this one is asking whether to open a calendar app.
  page = await signIn(browser, baseURL!, fan);
  await page.goto(`/shows/${showId}`);
  await expect(change(page).getByRole('heading', { name: 'Schedule changed' })).toBeVisible();
  await expect(page.getByTestId('show-status')).toHaveText('Rescheduled');
  await expect(change(page)).toContainText('8 PM PT');
  await expect(change(page)).toContainText('Official seller · Checked today');
  await expect(change(page)).toContainText('Possible same-day conflict');
  await expect(change(page).getByRole('link', { name: 'Check other show' })).toHaveAttribute('href', `/shows/${other}`);
  const moved = await calendarEntry(url, showId);
  expect(moved.uid).toBe(before.uid);
  expect(moved.sequence).toBeGreaterThan(before.sequence);
  expect(moved.start).toBe(at8(second));

  // "Got it" that isn't saved leaves the card, and can be pressed again.
  await setFault('reject', 'schedule.acknowledge');
  await change(page).getByRole('button', { name: 'Got it' }).click();
  await expect(page.locator('[data-sonner-toast]').first()).toBeVisible();
  await expect(change(page)).toBeVisible();
  expect(await scheduleChanges(showId)).toMatchObject([{ seen: false }]);
  await change(page).getByRole('button', { name: 'Got it' }).click();
  await expect(change(page)).toHaveCount(0);
  const fresh = await signIn(browser, baseURL!, fan);
  await fresh.goto(`/shows/${showId}`);
  await expect(fresh.getByRole('link', { name: /Private calendar/ })).toBeVisible();
  await expect(change(fresh)).toHaveCount(0);
  await expect(fresh.getByTestId('show-status')).toHaveText('Have tickets');

  // Postponed: no date is made up, and it isn't over when the old one passes.
  await readSeller(listing(tag, second, 'postponed'));
  await fresh.reload();
  await expect(fresh.getByTestId('show-status')).toHaveText('Postponed');
  await expect(change(fresh)).toContainText('Date postponed');
  await expect(change(fresh)).toContainText('Date pending');
  await expect(change(fresh).getByRole('button', { name: 'Got it' })).toHaveCount(0);

  const list = await signIn(browser, baseURL!, fan);
  await list.goto('/shows?view=upcoming');
  await expect(list.getByTestId('date-tbd-rail').getByRole('link', { name: new RegExp(`Mover ${tag}`) })).toBeVisible();

  // Cancelled, twice over. The purchase stays.
  await readSeller(listing(tag, second, 'cancelled'));
  await readSeller(listing(tag, second, 'cancelled'));
  expect(await stored()).toMatchObject([mine]);
  expect((await scheduleChanges(showId)).map((c) => c.kind)).toEqual(['moved', 'postponed', 'cancelled']);
  await fresh.reload();
  await expect(change(fresh)).toContainText('Show cancelled');
  await expect(fresh.getByTestId('refund-card')).toContainText('The seller has not provided a deadline.');
  await expect(fresh.getByRole('link', { name: 'Official refund instructions' })).toHaveAttribute('href', /^https:\/\/www\.ticketmaster\.com\//);
  const ended = await calendarEntry(url, showId);
  expect(ended).toMatchObject({ uid: before.uid, status: 'CANCELLED' });
  expect(ended.sequence).toBeGreaterThan(moved.sequence);

  // Revoked: the address is dead, and the next one is another.
  await fresh.goto('/preferences/calendar');
  await fresh.getByRole('button', { name: 'Revoke link' }).click();
  await fresh.getByRole('dialog').getByRole('button', { name: 'Revoke link' }).click();
  await expect(fresh.getByRole('button', { name: 'Subscribe privately' })).toBeVisible();
  expect((await fetch(url)).status).toBe(404);
  expect((await call(request, fan, 'schedule.subscribe')).url).not.toBe(url);
});

test('04B a page left open without a connection catches up with a move and a cancellation', async ({ browser, baseURL, request }) => {
  const tag = randomUUID().slice(0, 8);
  const showId = await ticketToListed(request, fan, tag, first);
  const page = await signIn(browser, baseURL!, fan);
  await page.goto(`/shows/${showId}`);
  await expect(page.getByRole('link', { name: /Private calendar/ })).toBeVisible();
  const strip = page.getByTestId('offline-strip');
  const missed = async (status: string) => {
    await page.context().setOffline(true);
    await expect(strip).toContainText('Offline');
    await readSeller(listing(tag, second, status));
  };

  await missed('rescheduled');
  await page.context().setOffline(false);
  await expect(change(page)).toContainText('Schedule changed');
  await expect(page.getByTestId('show-status')).toHaveText('Rescheduled');
  await expect(strip).toHaveCount(0);

  // The first tries fail: the page says that it is still checking.
  await missed('cancelled');
  await page.route('**/api/trpc/**schedule.forShow**', (route) => route.abort());
  await page.context().setOffline(false);
  await expect(strip).toContainText('Checking for changes');
  await expect(change(page)).toContainText('Schedule changed');
  await page.unroute('**/api/trpc/**schedule.forShow**');
  await expect(change(page)).toContainText('Show cancelled', { timeout: 30_000 });
  await expect(change(page).getByRole('button', { name: 'Got it' })).toHaveCount(0);
  await expect(page.getByTestId('refund-card')).toBeVisible();
  await expect(strip).toHaveCount(0);

  const fresh = await signIn(browser, baseURL!, fan);
  await fresh.goto(`/shows/${showId}`);
  await expect(change(fresh)).toContainText('Show cancelled');
});

test('04B a move somebody forwards is asked about, then goes on the ticket once', async ({ browser, baseURL, request }) => {
  const title = `Band ${randomUUID().slice(0, 8)}`;
  const showId = randomUUID();
  await call(request, fan, 'shows.create', {
    id: showId, kind: 'concert', headliner: { name: title }, venue: { name: 'The Independent', city: 'San Francisco', country: 'US' },
    date: first, seat: 'GA 12', notes: 'Ask Sam to come.', hasTickets: true, sourceRefs: { startTime: '20:00' },
  });
  const stored = async () => (await storedShows(fan)).find((s) => s.id === showId);
  const ticket = { state: 'ticketed', seat: 'GA 12', notes: 'Ask Sam to come.' };
  const refundBy = addDays(today, 10);
  modelAnswers({
    headliner: title, production_name: null, venue_name: 'The Independent', venue_city: 'San Francisco', date: first, time: null, link: null,
    confidence: 'high', kind: 'change', change: 'date', new_date: second, new_time: '19:30',
    refund_by_date: refundBy, refund_by_time: '17:00', time_zone: 'PT',
  });
  const { address } = await call(request, fan, 'emailForwarding.enable');
  await deliverEmail(address, {
    id: randomUUID(), subject: `${title} has been rescheduled`,
    body: `${title} at The Independent in San Francisco on ${written(first)} has been rescheduled.\nThe new date is ${written(second)} at 7:30 PM.\nRequest a refund by ${written(refundBy)} at 5:00 PM PT.`,
  });

  const page = await signIn(browser, baseURL!, fan);
  await page.goto('/preferences#email-forwarding');
  await page.getByRole('link', { name: /Review change of plans/ }).first().click();
  await expect(page.getByRole('heading', { name: 'This show has a new date' })).toBeVisible();
  expect(await stored(), 'nothing before the button').toMatchObject({ ...ticket, date: first });
  if (process.env.IMPORT_SHOTS) await page.screenshot({ path: `${process.env.IMPORT_SHOTS}/desktop-change.png` });

  // Saved, and its answer lost: the page says what it found out.
  await setFault('drop-ack', 'emailForwarding.saveNews');
  await page.getByRole('button', { name: 'Update my show' }).click();
  await expect.poll(stored).toMatchObject({ ...ticket, date: second });
  await expect(page.getByRole('heading', { name: 'This email was already taken care of' })).toBeVisible();
  expect(await scheduleChanges(showId)).toEqual([{ kind: 'moved', from: first, to: second, source: 'email', restored: false, seen: false }]);

  const fresh = await signIn(browser, baseURL!, fan);
  await fresh.goto(`/shows/${showId}`);
  await expect(change(fresh)).toContainText('7:30 PM');
  await expect(fresh.getByTestId('refund-card')).toContainText('5 PM PT');
});
