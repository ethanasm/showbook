import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
// By path: loaded as `@showbook/shared` from a module, its names don't resolve.
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { addDays, instantInZone } from '../../../packages/shared/src/utils/venue-time';
import { standInForApple } from './apple.mjs';
import { assertSavedOnce, knownToSeller, listedShow, pushesFor, saleReminders, scheduleChanges, setlistLooks, storedPhotos, storedPlans, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { calendarEntry, call, listing, readSeller, signIn, type Persona } from './schedule-helpers';
import { deliverEmail, modelAnswers, outsideCalls, runJob, setClock } from './stack.mjs';

/**
 * R5, one free pass from discovery to memory: the same show and account the
 * whole way, on a laptop at home and on a phone set to Tokyo. Every time on the
 * page is the venue's. The phone is a browser here; the iPhone app's own run
 * needs a signed build.
 */

const fan = PERSONAS.discovery_user;
const LA = 'America/Los_Angeles';
const first = addDays(todayInTimeZone(LA), 6);
const second = addDays(first, 7);
const saleAt = instantInZone(addDays(first, -3), '10:00', LA);
const PHONE = { timezoneId: 'Asia/Tokyo', viewport: { width: 390, height: 844 } };
const calls = (host: string) => outsideCalls().filter((c: { host: string }) => c.host === host).length;
const clockTo = (at: Date) => setClock(`${at.getTime() - Date.now()}ms`);
const utc = (at: Date) => at.toISOString().replace(/[-:]|\.000/g, '');

const apple = standInForApple();
test.beforeAll(apple.listen);
test.afterAll(apple.close);
test.afterEach(async () => {
  modelAnswers(null);
  await setClock(0);
});

/** At 7 PM, with tickets going on sale three days before its first date. */
function concert(tag: string, day: string, status?: string) {
  const event = listing(tag, day, status);
  return {
    ...event,
    dates: { ...event.dates, start: { localDate: day, localTime: '19:00:00' } },
    sales: { public: { startDateTime: saleAt.toISOString().replace('.000', ''), startTBD: false } },
  };
}

async function query(request: APIRequestContext, persona: Persona, procedure: string) {
  const answer = await request.get(`/api/trpc/${procedure}`, {
    headers: { authorization: `Bearer ${await mintSession(persona)}`, cookie: `${SESSION_COOKIE}=` },
  });
  return (await answer.json()).result.data.json;
}

/** A concert in Discover at a venue Showbook knows because somebody has been there. */
async function listed(request: APIRequestContext, follower: Persona, tag: string, day: string) {
  await call(request, PERSONAS.other_user, 'shows.create', {
    id: randomUUID(), kind: 'concert', headliner: { name: `Earlier ${tag}` },
    venue: { name: `Theater ${tag}`, city: 'Oakland', country: 'US' }, date: '2024-05-04', hasTickets: false,
  });
  const venueId = await knownToSeller(`Theater ${tag}`, `venue-${tag}`);
  await call(request, follower, 'venues.follow', { venueId });
  await readSeller(concert(tag, day));
  const show = await listedShow(`Mover ${tag}`);
  expect(show?.date).toBe(day);
  return show!;
}

test('R5 one free pass follows one show from Discover to a memory', async ({ browser, baseURL, request }) => {
  test.setTimeout(180_000);
  const ask = (procedure: string, json: object = {}, status = 200) => call(request, fan, procedure, json, status);
  const read = (procedure: string) => query(request, fan, procedure);
  const tag = randomUUID().slice(0, 6);
  const headliner = `Mover ${tag}`;
  const venue = `Theater ${tag}`;
  await ask('push.register', { installationId: randomUUID(), token: 'ef'.repeat(32), sandbox: true });
  await listed(request, fan, tag, first);
  const emailsBefore = calls('api.resend.com');

  // Save. Watched in Discover, with a private note.
  const laptop = await signIn(browser, baseURL!, fan);
  await laptop.goto('/discover');
  const row = laptop.locator('.discover-row:visible', { hasText: headliner });
  await row.getByRole('button', { name: /watch/i }).click();
  await expect(row.getByRole('button', { name: /watching/i })).toBeVisible();
  const mine = async () => (await storedShows(fan)).filter((s) => s.headliner === headliner);
  await expect.poll(async () => (await mine()).length).toBe(1);
  const { id } = (await mine())[0]!;
  const note = `Meet Maya by the fountain ${tag}`;
  await ask('shows.setNotes', { showId: id, notes: note });

  // Looked at on the phone and left, twice: nothing is used.
  const phone = await signIn(browser, baseURL!, fan, PHONE);
  for (let look = 0; look < 2; look++) {
    await phone.goto(`/preferences/subscription/pass?show=${id}`);
    await expect(phone.getByTestId('pass-preview')).toContainText('7 PM PT');
  }
  expect(await read('pass.status')).toMatchObject({ tier: 'free', passAvailable: true, pass: null });

  await phone.getByRole('button', { name: 'Activate for this show' }).click();
  await expect(phone.getByTestId('pass-active')).toContainText('7 PM PT');
  await laptop.goto('/preferences/subscription/pass');
  await expect(laptop.getByTestId('pass-active')).toContainText(headliner);
  const other = randomUUID();
  await ask('shows.create', {
    id: other, kind: 'comedy', headliner: { name: `Comic ${tag}` },
    venue: { name: `Cellar ${tag}`, city: 'San Francisco', country: 'US' }, date: addDays(second, 30), hasTickets: false,
  });
  await ask('pass.claim', { showId: other }, 409);
  expect(await read('pass.status')).toMatchObject({ tier: 'pass', pass: { id }, passAvailable: false });
  expect((await runJob('notifications/daily-digest')).state).toBe('completed');
  expect(calls('api.resend.com'), 'a pass has no daily email').toBe(emailsBefore);

  // Buy. A sale reminder is set, and the receipt comes before it is due.
  await laptop.goto(`/shows/${id}`);
  await laptop.getByTestId('sale-remind').click();
  await laptop.getByRole('dialog', { name: 'Sale reminder' }).getByRole('button', { name: 'Save reminder' }).click();
  await expect.poll(async () => (await saleReminders(fan)).length).toBe(1);

  const { address } = await ask('emailForwarding.enable');
  const details = { headliner, production_name: null, venue_name: venue, venue_city: 'Oakland', confidence: 'high' };
  modelAnswers({
    ...details, venue_state: 'California', date: first, time: '19:00', seat: 'Section 101, Row C, Seats 4, 5',
    price: '$120.00', ticket_count: 2, kind_hint: 'concert',
  });
  const receipt = {
    subject: 'Your order confirmation', id: randomUUID(),
    body: `Your order ${tag} is confirmed. You have 2 tickets.\n${headliner}\nSection 101, Row C, Seats 4, 5. Total $120.00`,
  };
  for (let sent = 0; sent < 2; sent++) expect((await deliverEmail(address, receipt)).status).toBe(200);
  await laptop.goto('/preferences');
  await laptop.getByRole('button', { name: /Ticket emails/ }).click();
  await laptop.getByRole('button', { name: 'Add selected (1)' }).click();
  await expect(laptop.getByTestId('forwarding-pending')).toHaveCount(0);

  const pass = {
    serialNumber: `w-${tag}`, passTypeIdentifier: 'pass.com.example', title: headliner, venueName: venue,
    date: first, time: '19:00', seat: 'Section 101 · Row C · Seat 4',
  };
  const review = await read(`wallet.review?input=${encodeURIComponent(JSON.stringify({ json: { pass } }))}`);
  expect([review.step, review.shows[0]?.id]).toEqual(['same', id]);
  await ask('wallet.save', { id: randomUUID(), pass, seen: review.seen });
  const ticket = {
    id, headliner, venue, city: 'Oakland', state: 'ticketed', seat: 'Section 101, Row C, Seats 4, 5', price_paid: '120.00', ticket_count: 2,
  };
  await assertSavedOnce(fan, { ...ticket, date: first, notes: note });
  expect(await read('pass.status')).toMatchObject({ tier: 'pass', pass: { id }, passEmails: 1 });
  await phone.goto('/preferences/subscription/pass');
  await expect(phone.getByTestId('pass-active')).toContainText('noon PT');

  // The sale opens, and nobody with a ticket hears of it.
  await clockTo(new Date(saleAt.getTime() - 5 * 60_000));
  await runJob('push/deliver');
  await clockTo(saleAt);
  await runJob('push/deliver');
  expect((await pushesFor(id)).filter((p) => p.status === 'done')).toEqual([]);
  await setClock(0);

  // In a window of its own: this opens the calendar app, and Chromium then takes no more clicks here.
  const calendar = await signIn(browser, baseURL!, fan);
  await calendar.goto(`/shows/${id}/calendar`);
  await calendar.getByRole('button', { name: 'Subscribe privately' }).click();
  await expect(calendar.getByText('Feed updated')).toBeVisible();
  await calendar.context().close();
  const { url } = await ask('schedule.subscribe');
  const before = await calendarEntry(url, id);
  expect(before.start).toBe(utc(instantInZone(first, '19:00', LA)));
  expect(await (await fetch(url)).text()).not.toContain(other);

  // Move. The seller gives it a later date, and is read again.
  await readSeller(concert(tag, second, 'rescheduled'));
  await readSeller(concert(tag, second, 'rescheduled'));
  expect(await scheduleChanges(id)).toMatchObject([{ kind: 'moved', from: first, to: second }]);
  await assertSavedOnce(fan, { ...ticket, date: second, notes: note });
  const moved = await calendarEntry(url, id);
  expect(moved).toMatchObject({ uid: before.uid, start: utc(instantInZone(second, '19:00', LA)) });
  expect(moved.sequence).toBeGreaterThan(before.sequence);
  await phone.goto(`/shows/${id}`);
  await phone.getByTestId('schedule-change').getByRole('button', { name: 'Got it' }).click();
  await expect(phone.getByTestId('schedule-change')).toHaveCount(0);

  // The venue writes with new doors. Mail is refused while the clock is moved, so it comes first.
  const written = new Date(`${second}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  modelAnswers({
    ...details, kind: 'info', date: second, time: null, link: null, doors_time: '17:30', entrance: 'North gate', instructions: ['Clear bags only.'],
  });
  const doors = { subject: 'Know before you go', body: `${headliner} at ${venue}, ${written}.\nDoors open at 5:30 PM.\nPlease use the North gate.\nClear bags only.` };
  expect((await deliverEmail(address, doors)).status).toBe(200);
  await laptop.goto('/preferences#email-forwarding');
  await laptop.reload();
  await laptop.getByRole('link', { name: /Review venue message/ }).first().click();
  await laptop.getByRole('button', { name: 'Save instructions' }).click();
  await laptop.waitForURL(`**/shows/${id}`);
  expect(await storedPlans(id)).toMatchObject([{ doors: '17:30:00', entrance: 'North gate', for_date: second }]);

  // Both of the old date's ends go by: the first start, and noon the day after.
  for (const passed of [instantInZone(first, '19:05', LA), instantInZone(addDays(first, 1), '12:05', LA)]) {
    await clockTo(passed);
    expect((await runJob('shows/nightly')).state).toBe('completed');
    expect(await read('pass.status')).toMatchObject({ tier: 'pass', pass: { id } });
    await assertSavedOnce(fan, { ...ticket, date: second, notes: note });
  }

  // Attend. The ticket is opened from Home, and stays when the signal goes.
  const at = instantInZone(second, '17:00', LA);
  await clockTo(at);
  const tonight = await signIn(browser, baseURL!, fan, PHONE);
  await tonight.clock.install({ time: at });
  await tonight.goto('/home');
  await tonight.getByRole('link', { name: new RegExp(headliner) }).first().click();
  await tonight.waitForURL(`**/shows/${id}`);
  const evening = tonight.getByTestId('evening-card');
  await expect(evening).toContainText('5:30 PM PT');
  await expect(evening).toContainText('North gate');
  await expect(tonight.getByText('Section 101, Row C, Seats 4, 5').first()).toBeVisible();
  await tonight.context().setOffline(true);
  await tonight.clock.runFor(30_000);
  await expect(evening).toContainText('5:30 PM PT');
  await expect(tonight.getByText('Section 101, Row C, Seats 4, 5').first()).toBeVisible();
  await tonight.context().setOffline(false);
  await tonight.context().close();

  // The night is over, and the worker puts it in the history.
  const morning = instantInZone(addDays(second, 1), '09:00', LA);
  await clockTo(morning);
  for (let run = 0; run < 2; run++) expect((await runJob('shows/nightly')).state).toBe('completed');
  await assertSavedOnce(fan, { ...ticket, state: 'past', attendance: null, date: second });
  const after = await signIn(browser, baseURL!, fan);
  await after.clock.install({ time: morning });
  await after.goto(`/shows/${id}/memory`);
  await after.getByTestId('memory-photo-input').setInputFiles({ name: 'encore.png', mimeType: 'image/png', buffer: await laptop.screenshot() });
  await after.getByTestId('memory-text').fill('She knew every word.');
  await after.getByTestId('memory-save').click();
  await after.waitForURL(`**/shows/${id}`);

  const kept = async () => {
    await assertSavedOnce(fan, { ...ticket, state: 'past', date: second, notes: `${note}\n\nShe knew every word.` });
    expect((await storedPhotos(id)).map((p) => p.status)).toEqual(['ready']);
    const fresh = await signIn(browser, baseURL!, fan, PHONE);
    await fresh.goto(`/shows/${id}`);
    await expect(fresh.getByTestId('show-status')).toHaveText('Attended');
    await expect(fresh.getByTestId('after-card')).toContainText(note);
    await expect(fresh.getByTestId('after-card')).toContainText('She knew every word.');
    await expect.poll(() => fresh.getByTestId('after-card').locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(fresh.getByTestId('sale-card')).toHaveCount(0);
    await expect(fresh.getByTestId('evening-card')).toHaveCount(0);
    await fresh.context().close();
  };
  await kept();

  // Expire. Open right up to noon at the venue, closed from then on.
  const noon = instantInZone(addDays(second, 1), '12:00', LA);
  await clockTo(new Date(noon.getTime() - 60_000));
  expect(await read('pass.status')).toMatchObject({ tier: 'pass', pass: { id } });
  await clockTo(new Date(noon.getTime() + 1_000));
  expect(await read('pass.status')).toMatchObject({ tier: 'free', passAvailable: false, pass: null });
  await ask('pass.claim', { showId: other }, 409);
  // Its setlist is looked for twice more, a day apart, and then never again.
  const looks: (number | null)[] = [];
  for (const days of [0, 1, 2, 3]) {
    await clockTo(new Date(noon.getTime() + days * 86_400_000 + 3_600_000));
    for (let run = 0; run < 2; run++) expect((await runJob('enrichment/setlist-retry')).state).toBe('completed');
    await runJob('shows/nightly');
    looks.push(await setlistLooks(id));
  }
  expect(looks).toEqual([1, null, null, null]);
  await kept();
  expect((await pushesFor(id)).filter((p) => p.kind.startsWith('sale') && p.status === 'done')).toEqual([]);

  // Somebody else with the link, or an old notification, sees nothing of it.
  const stranger = await signIn(browser, baseURL!, PERSONAS.free_user);
  await stranger.goto(`/shows/${id}`);
  await expect(stranger.getByText(note)).toHaveCount(0);
  await expect(stranger.getByText('Section 101')).toHaveCount(0);
});

test('R5 a pass without a ticket ends when the show starts, and "I have tickets" carries it to noon', async ({ request }) => {
  const day = addDays(first, 2);
  const people = [PERSONAS.unbought_user, PERSONAS.bought_user];
  const { id: announcementId } = await listed(request, people[0]!, randomUUID().slice(0, 6), day);
  for (const person of people) {
    const { id } = await call(request, person, 'discover.watchlist', { announcementId });
    await call(request, person, 'pass.claim', { showId: id });
    if (person === PERSONAS.bought_user) await call(request, person, 'shows.updateState', { showId: id, newState: 'ticketed' });
  }
  const tiers = async (at: Date) => {
    await clockTo(at);
    return Promise.all(people.map(async (p) => (await query(request, p, 'pass.status')).tier));
  };
  expect(await tiers(instantInZone(day, '18:59', LA))).toEqual(['pass', 'pass']);
  expect(await tiers(instantInZone(day, '19:01', LA))).toEqual(['free', 'pass']);
  expect(await tiers(instantInZone(addDays(day, 1), '12:01', LA))).toEqual(['free', 'free']);

  // Only the one with a ticket was there, and nothing says otherwise.
  expect((await runJob('shows/nightly')).state).toBe('completed');
  expect(await storedShows(PERSONAS.unbought_user)).toEqual([]);
  expect(await storedShows(PERSONAS.bought_user)).toMatchObject([{ state: 'past', attendance: null }]);
});
