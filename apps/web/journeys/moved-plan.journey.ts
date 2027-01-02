import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { addDays, instantInZone } from '../../../packages/shared/src/utils/venue-time';
import { storedPlans } from './observe.mjs';
import { PERSONAS } from './personas.mjs';
import { call, listing, readSeller, signIn, ticketToListed } from './schedule-helpers';
import { setClock } from './stack.mjs';

test.afterEach(async () => {
  await setClock(0);
});

test('04B a queued entry note keeps the new gate and times after the seller moves the show', async ({ browser, baseURL, request }) => {
  test.setTimeout(90_000);
  const user = PERSONAS.pro_user;
  const tag = randomUUID().slice(0, 8);
  const first = addDays(new Date().toISOString().slice(0, 10), 4);
  const later = addDays(first, 6);
  const showId = await ticketToListed(request, user, tag, first);
  const initial = {
    showId, forDate: first, doors: '18:30', ends: '23:00', entrance: 'North gate', entryNotes: 'Clear bags only',
  };
  await call(request, user, 'shows.setPlan', initial);

  // Replay the full payload sent by PlanSheet when only the entry note changed.
  // A phone can still have this in its outbox when the seller changes the date.
  const { showId: _id, forDate: _date, ...was } = initial;
  const queued = { ...initial, entryNotes: 'Bring photo ID', was };
  // The same from an app that doesn't say what the form opened with.
  const { was: _was, ...fromOlderApp } = queued;
  const move = listing(tag, later, 'rescheduled');
  const readSellerAgain = async (localTime: string) => {
    move.dates.start.localTime = localTime;
    await readSeller(move);
    await readSeller(move);
  };
  await readSellerAgain('21:30:00');

  const phone = await signIn(browser, baseURL!, user, {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Asia/Tokyo',
  });
  const read = async () => {
    const response = await phone.request.get('/api/trpc/shows.detail', {
      params: { input: JSON.stringify({ json: { showId } }) },
    });
    expect(response.status()).toBe(200);
    return (await response.json()).result.data.json;
  };
  const zone = 'America/Los_Angeles';
  const start = instantInZone(later, '21:30', zone);
  expect(await read()).toMatchObject({
    date: later, clock: { start: '21:30', startsAt: start.toISOString(), doors: null },
    plan: { entrance: 'North gate', entryNotes: initial.entryNotes },
  });
  // Another device updates the entrance and times for the new date.
  const updated = { ...initial, forDate: later, doors: '19:30', ends: '23:30', entrance: 'South gate' };
  await call(request, user, 'shows.setPlan', { ...updated, was: { ...was, doors: null, ends: null } });
  const at = instantInZone(later, '17:30', zone);
  await setClock(`${at.getTime() - Date.now()}ms`);
  await phone.clock.install({ time: at });
  await phone.goto(`/shows/${showId}`);
  const hero = phone.getByTestId('show-hero');
  await expect(hero).toContainText('Tonight');
  await expect(hero).toContainText('9:30 PM');
  await expect(phone.getByTestId('show-stub')).toContainText(/2h|1h 59m/);
  await expect(phone.getByTestId('evening-card')).toContainText('South gate');

  // Nobody can tell what that one edited, so it is refused and nothing changes.
  const refused = await phone.request.post('/api/trpc/shows.setPlan', { data: { json: fromOlderApp } });
  expect(refused.status(), await refused.text()).toBe(409);
  expect(await storedPlans(showId)).toMatchObject([{ doors: '19:30:00', entrance: 'South gate', entry_notes: initial.entryNotes }]);

  // The first reply could be lost. Neither delivery may undo the entrance change.
  for (const _again of [1, 2]) {
    await call(request, user, 'shows.setPlan', queued);
    expect(await storedPlans(showId)).toMatchObject([{
      for_date: later, doors: '19:30:00', ends: '23:30:00', entrance: 'South gate', entry_notes: 'Bring photo ID',
    }]);
  }
  expect(await read()).toMatchObject({
    date: later, clock: { start: '21:30', startsAt: start.toISOString(), doors: updated.doors, ends: updated.ends },
  });

  // A note typed on the new date, where the start is the one the move gave it.
  const shown = { start: '21:30', doors: updated.doors, ends: updated.ends, entrance: updated.entrance, entryNotes: 'Bring photo ID' };
  await readSellerAgain('21:45:00');
  await call(request, user, 'shows.setPlan', { showId, forDate: later, ...shown, entryNotes: 'Gate staff are early', was: shown });
  expect((await read()).clock.start).toBe('21:45');
  await call(request, user, 'shows.setPlan', { showId, forDate: later, ...shown, start: '21:30', was: { ...shown, start: '21:45', entryNotes: 'Gate staff are early' } });
  expect((await read()).clock.start).toBe('21:30');
  await phone.reload();
  await expect(hero).toContainText('9:30 PM');
  await expect(phone.getByTestId('show-stub')).toContainText(/2h|1h 59m/);
  await expect(phone.getByTestId('evening-card')).toContainText('Bring photo ID');
  await expect(phone.getByTestId('evening-card')).toContainText('South gate');
});
