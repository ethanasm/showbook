import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { addDays } from '../../../packages/shared/src/utils/venue-time';
import { scheduleChanges } from './observe.mjs';
import { PERSONAS } from './personas.mjs';
import { call, listing, readSeller, signIn, ticketToListed } from './schedule-helpers';

/** A cancelled show gives its free pass back, once, and the calendar follows the pass. */

const fan = PERSONAS.free_user;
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
