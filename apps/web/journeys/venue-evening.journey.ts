import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
// By path: loaded as `@showbook/shared` from a module, its names don't resolve.
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { addDays, instantInZone } from '../../../packages/shared/src/utils/venue-time';
import { markOutdoors } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { deliverEmail, modelAnswers, outsideCalls, runJob, setClock, setFault } from './stack.mjs';

/** 03A: the venue's rules, its email and the weather, on the night they are for. */

const LA = 'America/Los_Angeles';
const night = addDays(todayInTimeZone(LA), 2);
const SHOTS = process.env.VENUE_SHOTS;

test.afterEach(async () => {
  modelAnswers(null);
  await setFault('none', '');
  await setClock(0);
});

async function signIn(browser: Browser, baseURL: string, at?: Date): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(PERSONAS.pro_user), url: baseURL, httpOnly: true, sameSite: 'Lax' },
  ]);
  const page = await context.newPage();
  if (at) await page.clock.install({ time: at });
  return page;
}

const forecasts = () => outsideCalls().filter((call: { host: string }) => call.host === 'weatherkit.apple.com').length;

test('rules, curfew and weather reach the show on its night, and indoors nobody asks for weather', async ({ browser, baseURL }) => {
  const before = forecasts();
  const page = await signIn(browser, baseURL!);
  const call = async (procedure: string, input: object) => {
    const answer = await page.request.post(`/api/trpc/${procedure}`, { data: { json: input } });
    expect(answer.status(), await answer.text()).toBe(200);
    return (await answer.json()).result.data.json;
  };
  const id = randomUUID();
  const title = `Golden Hour ${id.slice(0, 6)}`;
  const venue = `Greek Theatre ${id.slice(0, 6)}`;
  await call('shows.create', {
    id, kind: 'concert', headliner: { name: title }, date: night, hasTickets: true, seat: 'Sec C Row 9', notes: 'Meet Maya by the fountain.',
    venue: { name: venue, city: 'Berkeley', country: 'US', lat: 37.87, lng: -122.25, tmVenueId: `tm-${id}` },
    sourceRefs: { startTime: '19:00' },
  });

  // The night before, the venue's own page is read.
  expect((await runJob('backfill/venue-photos')).state).toBe('completed');
  const at = instantInZone(night, '17:45', LA);
  await setClock(`${at.getTime() - Date.now()}ms`);
  const tonight = await signIn(browser, baseURL!, at);
  await tonight.goto(`/shows/${id}`);
  const card = tonight.getByTestId('evening-card');
  await expect(card).toContainText('2001 Gayley Rd · Berkeley');
  await expect(card).toContainText('Clear bags only. No glass. Venue guide checked');
  await expect(tonight.getByTestId('forecast-card')).toHaveCount(0);
  // Nobody knows the doors yet, so their email is asked for.
  await expect(tonight.getByTestId('add-venue-email')).toHaveAttribute('href', '/preferences#email-forwarding');
  expect(forecasts()).toBe(before);

  // The venue had written the day before. What was kept is on the show, in a browser that didn't save it.
  await setClock(0);
  const { address } = await call('emailForwarding.enable', {});
  modelAnswers({
    kind: 'info', headliner: title, production_name: null, venue_name: venue, venue_city: 'Berkeley', date: night, time: null, link: null,
    confidence: 'high', doors_time: '18:30', entrance: 'North gate', instructions: ['Clear bags only.', 'Curfew is 11 PM.'],
  });
  const written = new Date(`${night}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const sent = await deliverEmail(address, {
    subject: 'Know before you go',
    body: `${title} at ${venue}, ${written}.\nDoors open at 6:30 PM.\nPlease use the North gate.\nClear bags only.\nCurfew is 11 PM.`,
  });
  expect(sent.status).toBe(200);
  await page.goto('/preferences#email-forwarding');
  await page.getByRole('link', { name: /Review venue message/ }).first().click();
  await page.getByRole('button', { name: 'Save instructions' }).click();
  await page.waitForURL(`**/shows/${id}`);

  await setClock(`${at.getTime() - Date.now()}ms`);
  await markOutdoors(id);
  await tonight.reload();
  await expect(card).toContainText('Curfew');
  await expect(card).toContainText('11 PM PT');
  await expect(card).toContainText('North gate');
  await expect(card).toContainText("Clear bags only. From the venue's email.");
  await expect(tonight.getByTestId('add-venue-email')).toHaveCount(0);
  await tonight.getByTestId('entry-row').click();
  await expect(tonight.getByRole('dialog', { name: 'Before leaving' })).toContainText('while you’re online');
  await tonight.keyboard.press('Escape');
  await card.locator('summary').click();
  await expect(card.getByTestId('venue-email')).toBeVisible();
  const forecast = tonight.getByTestId('forecast-card');
  await expect(forecast).toContainText('58° → 46°F · Light rain after 9 PM');
  await expect(forecast.getByRole('link', { name: 'Apple Weather · Legal' })).toHaveAttribute('href', /^https:\/\/weatherkit\.apple\.com\//);
  await card.locator('summary').click();
  if (SHOTS) {
    for (const [name, width, height] of [['desktop', 1440, 1100], ['phone', 390, 1500], ['ipad', 820, 1400]] as const) {
      await tonight.setViewportSize({ width, height });
      await tonight.screenshot({ path: `${SHOTS}/night-${name}.png` });
    }
  }

  // Opened again within the hour, the same answer serves.
  const asked = forecasts();
  expect(asked).toBe(before + 1);
  await tonight.reload();
  await expect(forecast).toBeVisible();
  expect(forecasts()).toBe(asked);

  // Without a connection an old forecast is no forecast; the rules stay.
  await tonight.context().setOffline(true);
  await expect(tonight.getByTestId('offline-strip')).toBeVisible();
  await expect(forecast).toHaveCount(0);
  await expect(card).toContainText('11 PM PT');
  await tonight.context().setOffline(false);
  await expect(forecast).toBeVisible();

  // Taken off the show, the email's rules go and the venue's guide is back.
  // What the person wrote over it stays, and a second look never asks again.
  await card.locator('summary').click();
  await card.getByTestId('edit-plan').click();
  const plan = tonight.getByTestId('plan-form');
  await plan.getByLabel('Entrance').fill('East gate');
  await plan.getByRole('button', { name: 'Save' }).click();
  await expect(card).toContainText('East gate');
  await expect(plan).toHaveCount(0);
  if (!(await card.getByTestId('venue-email').isVisible())) await card.locator('summary').click();
  await card.getByTestId('venue-email').click();
  await tonight.waitForURL('**/add/news/**');
  await expect(tonight.getByRole('heading', { name: 'From the venue' })).toBeVisible();
  await expect(tonight.getByRole('button', { name: 'Skip' })).toHaveCount(0);
  await tonight.getByRole('button', { name: 'Remove' }).click();
  await tonight.goto(`/shows/${id}`);
  await expect(card).toContainText('Venue guide checked');
  await expect(card).not.toContainText('Curfew');
  await expect(card).toContainText('East gate');
});
