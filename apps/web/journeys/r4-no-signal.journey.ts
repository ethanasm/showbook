import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
// By path: loaded as `@showbook/shared` from a module, its names don't resolve.
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { addDays, instantInZone } from '../../../packages/shared/src/utils/venue-time';
import { assertSavedOnce, markOutdoors, storedPlans, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { deliverEmail, modelAnswers, outsideCalls, runJob, setClock } from './stack.mjs';

/**
 * R4, the venue has no signal: a forwarded ticket, the venue's email, and a
 * correction that arrives while the phone is offline. The phone is set to
 * Tokyo; every time on the page is the venue's.
 */

const fan = PERSONAS.pro_user;
const LA = 'America/Los_Angeles';
const night = addDays(todayInTimeZone(LA), 4);
const written = new Date(`${night}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const weatherCalls = () => outsideCalls().filter((call: { host: string }) => call.host === 'weatherkit.apple.com').length;

test.afterEach(async () => {
  modelAnswers(null);
  await setClock(0);
});

test('R4 the seat stays without a signal, and the corrected doors win once it is back', async ({ browser, baseURL }) => {
  const at = instantInZone(night, '17:00', LA);
  const toTheNight = () => setClock(`${at.getTime() - Date.now()}ms`);
  const session = async (options: { tonight?: boolean } = {}): Promise<Page> => {
    const context = await browser.newContext({
      baseURL,
      ...(options.tonight ? { timezoneId: 'Asia/Tokyo', viewport: { width: 390, height: 844 } } : {}),
    });
    await context.addCookies([
      { name: SESSION_COOKIE, value: await mintSession(fan), url: baseURL!, httpOnly: true, sameSite: 'Lax' },
    ]);
    const page = await context.newPage();
    if (options.tonight) await page.clock.install({ time: at });
    return page;
  };
  const home = await session();
  const call = async (procedure: string, json: object = {}) => {
    const answer = await home.request.post(`/api/trpc/${procedure}`, { data: { json } });
    expect(answer.status(), await answer.text()).toBe(200);
    return (await answer.json()).result.data.json;
  };
  const { address } = await call('emailForwarding.enable');

  const tag = randomUUID().slice(0, 6);
  const watch = async (title: string, venue: string, lat: number, lng: number, city: string, startTime?: string) => {
    const id = randomUUID();
    await call('shows.create', {
      id, kind: 'concert', headliner: { name: title }, date: night, hasTickets: false, notes: `Meet Maya ${tag}`,
      venue: { name: venue, city, country: 'US', lat, lng, tmVenueId: `tm-${id}` },
      ...(startTime ? { sourceRefs: { startTime } } : {}),
    });
    return id;
  };
  const receipt = async (title: string, venue: string, city: string, seat: string) => {
    modelAnswers({
      headliner: title, production_name: null, venue_name: venue, venue_city: city, venue_state: 'California', date: night,
      time: '19:00', seat, price: '$120.00', ticket_count: 2, kind_hint: 'concert', confidence: 'high',
    });
    const mail = { subject: 'Your order confirmation', body: `Your order is confirmed. You have 2 tickets.\n${title}\n${seat}. Total $120.00`, id: randomUUID() };
    // Twice, as mail servers do.
    for (let i = 0; i < 2; i++) expect((await deliverEmail(address, mail)).status).toBe(200);
    await home.goto('/preferences');
    await home.getByRole('button', { name: /Ticket emails/ }).click();
    await home.getByRole('button', { name: 'Add selected (1)' }).click();
    await expect(home.getByTestId('forwarding-pending')).toHaveCount(0);
  };
  const venueEmail = async (title: string, venue: string, city: string, doors: string, clock: string, entrance: string) => {
    modelAnswers({
      kind: 'info', headliner: title, production_name: null, venue_name: venue, venue_city: city, date: night, time: null, link: null,
      confidence: 'high', doors_time: doors, entrance, instructions: ['Clear bags only.'],
    });
    const sent = await deliverEmail(address, {
      subject: 'Know before you go', id: randomUUID(),
      body: `${title} at ${venue}, ${written}.\nDoors open at ${clock}.\nPlease use the ${entrance}.\nClear bags only.`,
    });
    expect(sent.status).toBe(200);
    await home.goto('/preferences#email-forwarding');
    await home.reload();
    await home.getByRole('link', { name: /Review venue message/ }).first().click();
  };

  // A watched show becomes the ticket, and the venue writes about it.
  const greek = { title: `Golden Hour ${tag}`, venue: `Greek Theatre ${tag}` };
  const id = await watch(greek.title, greek.venue, 37.87, -122.25, 'Berkeley');
  await receipt(greek.title, greek.venue, 'Berkeley', 'Sec C Row 9');
  await venueEmail(greek.title, greek.venue, 'Berkeley', '18:30', '6:30 PM', 'North gate');
  await home.getByRole('button', { name: 'Save instructions' }).click();
  await home.waitForURL(`**/shows/${id}`);
  const ticket = { headliner: greek.title, venue: greek.venue, city: 'Berkeley', date: night, id, state: 'ticketed', seat: 'Sec C Row 9', price_paid: '120.00', ticket_count: 2, notes: `Meet Maya ${tag}` };
  await assertSavedOnce(fan, ticket);

  // An indoor show on the same night, of which only the start is known.
  const jazz = { title: `Quartet ${tag}`, venue: `Jazz Room ${tag}` };
  const indoor = await watch(jazz.title, jazz.venue, 37.776, -122.421, 'San Francisco', '19:30');
  await call('shows.updateState', { showId: indoor, newState: 'ticketed', seat: 'Row F 7' });
  expect((await runJob('backfill/venue-photos')).state).toBe('completed');

  // From Home on the night, on a phone that thinks it is in Tokyo.
  await markOutdoors(id);
  await toTheNight();
  const phone = await session({ tonight: true });
  await phone.goto('/');
  await phone.getByRole('link', { name: new RegExp(greek.title) }).first().click();
  await phone.waitForURL(`**/shows/${id}`);
  const hero = phone.getByTestId('show-hero');
  const card = phone.getByTestId('evening-card');
  await expect(hero).toContainText('Sec C Row 9');
  await expect(hero).toContainText('Doors 6:30 PM PT');
  await expect(card).toContainText('North gate');
  await expect(card.getByRole('link', { name: 'Directions' })).toBeVisible();
  await expect(card).toContainText('Clear bags only');
  await expect(phone.getByTestId('forecast-card')).toBeVisible();

  // No signal. The venue corrects itself, and the fan's laptop at home has it.
  await phone.context().setOffline(true);
  await expect(phone.getByTestId('offline-strip')).toContainText('Offline · Plan saved at 5 PM PT');
  await setClock(0);
  await venueEmail(greek.title, greek.venue, 'Berkeley', '18:15', '6:15 PM', 'South lobby');
  await expect(home.getByRole('heading', { name: 'Your entry has changed' })).toBeVisible();
  await home.getByText('New time from the email').click();
  await home.getByRole('button', { name: 'Update plan' }).click();
  await home.waitForURL(`**/shows/${id}`);
  await toTheNight();

  // The phone still has the seat and says how old its plan is. It offers nothing that can't open,
  // no weather that may be wrong, and no claim to be a ticket.
  await expect(hero).toContainText('Sec C Row 9');
  await expect(card).toContainText('North gate');
  await expect(phone.getByTestId('forecast-card')).toHaveCount(0);
  await expect(phone.getByTestId('action-open-tickets')).toHaveCount(0);
  await expect(hero).toContainText('Bring your official ticket for entry.');

  // Back online, the correction wins, once.
  await phone.context().setOffline(false);
  await expect(hero).toContainText('Doors 6:15 PM PT');
  await expect(card).toContainText('South lobby');
  await expect(card).not.toContainText('North gate');
  await expect(phone.getByTestId('offline-strip')).toHaveCount(0);
  await expect(phone.getByTestId('forecast-card')).toBeVisible();
  const plans = await storedPlans(id);
  expect(plans).toHaveLength(1);
  expect(plans[0]).toMatchObject({ doors: '18:15:00', entrance: 'South lobby' });
  await assertSavedOnce(fan, ticket);

  // Indoors: the start and nothing made up, and nobody asks for weather.
  const before = weatherCalls();
  await phone.goto(`/shows/${indoor}`);
  await expect(hero).toContainText('7:30 PM PT');
  await expect(hero).toContainText('Row F 7');
  await expect(hero).not.toContainText('Doors');
  await expect(card).not.toContainText('Curfew');
  await expect(phone.getByTestId('add-venue-email')).toBeVisible();
  await expect(phone.getByTestId('forecast-card')).toHaveCount(0);
  expect(weatherCalls()).toBe(before);

  // Its venue writes: only that show changes.
  await setClock(0);
  await venueEmail(jazz.title, jazz.venue, 'San Francisco', '18:45', '6:45 PM', 'Franklin Street');
  await home.getByRole('button', { name: 'Save instructions' }).click();
  await home.waitForURL(`**/shows/${indoor}`);
  await toTheNight();
  await phone.reload();
  await expect(hero).toContainText('Doors 6:45 PM PT');
  await expect(card).toContainText('Franklin Street');
  expect(await storedPlans(id)).toEqual(plans);

  // The night is over at the venue: history has it once, with the seat, the price and the note.
  await setClock(`${instantInZone(addDays(night, 1), '04:05', LA).getTime() - Date.now()}ms`);
  expect((await runJob('shows/nightly')).state).toBe('completed');
  expect((await runJob('shows/nightly')).state).toBe('completed');
  await assertSavedOnce(fan, { ...ticket, state: 'past' });
  expect((await storedShows(fan)).filter((s) => s.id === indoor)).toMatchObject([{ state: 'past', seat: 'Row F 7' }]);
});
