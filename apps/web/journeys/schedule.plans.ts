import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { addDays } from '../../../packages/shared/src/utils/venue-time';
import { scheduleChanges, storedShows } from './observe.mjs';
import { PERSONAS } from './personas.mjs';
import { call, listing, readSeller, signIn, ticketToListed } from './schedule-helpers';

/** A cancelled show gives its free pass back, once, and the calendar follows the pass. */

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

  for (const _again of [1, 2]) await readSeller(listing(tag, later, 'rescheduled'), matinee);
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
  const page = await signIn(browser, baseURL!, mover);
  await page.goto(`/shows/${evening}`);
  await expect(page.getByTestId('schedule-change')).toContainText('Schedule changed');
  await page.goto(`/shows/${other}`);
  await expect(page.getByTestId('schedule-change')).toHaveCount(0);
});
