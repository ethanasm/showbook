import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { saleMoment } from '../../../packages/shared/src/sale-words';
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { addDays, instantInZone } from '../../../packages/shared/src/utils/venue-time';
import { standInForApple } from './apple.mjs';
import { alertSettings, closeSales, listConcert, moveSale, pushesFor, saleReminders, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { baseUrl, openPage, runJob, setClock, setFault } from './stack.mjs';

/**
 * R1, step 1 (01C): a club night watched from Discover, a reminder for its
 * presale, and the presale moving afterwards. What is set here is read back in
 * a browser that wasn't there, and the reminder reaches the phone at the new
 * time without naming the show.
 */

const user = PERSONAS.other_user;
const PT = 'America/Los_Angeles';
const today = todayInTimeZone(PT);
const presale = instantInZone(addDays(today, 3), '12:00', PT);
const moved = instantInZone(addDays(today, 3), '14:00', PT);

const phone = 'cd'.repeat(32);
const apple = standInForApple();
test.beforeAll(apple.listen);
test.afterAll(apple.close);
test.afterEach(async () => {
  await setFault('none', '');
  await setClock('0');
});

/** What the phone app asks the server itself. */
async function call(request: APIRequestContext, procedure: string, json: object) {
  const answer = await request.post(`/api/trpc/${procedure}`, {
    headers: { authorization: `Bearer ${await mintSession(user)}`, cookie: `${SESSION_COOKIE}=` }, data: { json },
  });
  expect(answer.status(), await answer.text()).toBe(200);
}

async function signIn(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: baseUrl, timezoneId: PT, colorScheme: 'dark' });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(user), url: baseUrl, httpOnly: true, sameSite: 'Lax' },
  ]);
  return context.newPage();
}

/** Set ALERT_SHOTS=<dir> to also write captures, at a laptop's and an iPad's size. */
async function shoot(page: Page, name: string) {
  if (!process.env.ALERT_SHOTS) return;
  for (const [size, width, height] of [['web', 1440, 960], ['pad', 820, 1180]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `${process.env.ALERT_SHOTS}/${size}-${name}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('01C a presale reminder is kept, follows the sale when it moves, and arrives once', async ({ browser, request }) => {
  const tag = randomUUID().slice(0, 6);
  const artist = `North Coast ${tag}`;
  const { venueId, performanceId } = await listConcert({
    artist, venue: `The Independent ${tag}`, day: addDays(today, 41),
    sales: [
      { name: 'Member presale', startsAt: presale, endsAt: instantInZone(addDays(today, 4), '18:00', PT) },
      { startsAt: instantInZone(addDays(today, 5), '10:00', PT) },
    ],
  });
  await call(request, 'venues.follow', { venueId });
  await call(request, 'push.register', { installationId: randomUUID(), token: phone, sandbox: true });

  const page = await signIn(browser);
  await openPage(page, '/discover');
  const row = page.locator('.discover-row:visible', { hasText: artist });
  await row.getByRole('button', { name: /watch/i }).click();
  await expect(row.getByRole('button', { name: /watching/i })).toBeVisible();
  const stored = async () => (await storedShows(user)).filter((s) => s.headliner === artist);
  await expect.poll(async () => (await stored()).length).toBe(1);
  const [show] = await stored();

  // Programs are only names, and the card says that the issuer decides.
  await openPage(page, `/preferences/alerts?show=${show.id}`);
  await page.getByRole('checkbox', { name: 'Member presales', exact: true }).check();
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('at least one program');
  await page.getByLabel('Your programs').fill('Member');
  await page.getByLabel('From').fill('03:00');
  await page.getByLabel('Until').fill('04:00');
  await page.getByRole('checkbox', { name: 'Artists I’ve seen before', exact: true }).check();
  const before = await alertSettings(user);
  await setFault('reject', 'alerts.save');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('didn’t save');
  expect(await alertSettings(user), 'a refused save leaves nothing behind').toEqual(before);
  await expect(page.getByLabel('From'), 'and what was typed is still there').toHaveValue('03:00');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved')).toBeVisible();
  await expect(page.getByRole('main').getByRole('alert'), 'the earlier failure is gone').toHaveCount(0);
  expect(await alertSettings(user)).toMatchObject({ seen: true, programs: ['Member'], from: '03:00', until: '04:00' });
  await shoot(page, 'alerts');

  await openPage(page, `/shows/${show.id}`);
  const card = page.getByTestId('sale-card');
  await expect(card).toContainText(saleMoment(presale, PT));
  await expect(card).toContainText('The issuer checks eligibility');
  await expect(card.getByRole('link', { name: 'Official event page' })).toHaveAttribute('href', /tickets\.example/);

  await shoot(page, 'sale');

  // A save that fails says so and can be tried again.
  await card.getByTestId('sale-remind').click();
  const popup = page.getByRole('dialog', { name: 'Sale reminder' });
  await setFault('reject', 'sales.setReminder');
  await popup.getByRole('button', { name: 'Save reminder' }).click();
  await expect(popup.getByRole('alert')).toContainText('didn’t save');
  expect(await saleReminders(user)).toHaveLength(0);
  await popup.getByLabel('Before the sale').selectOption({ label: '15 minutes' });
  await shoot(page, 'reminder');
  await popup.getByRole('button', { name: 'Save reminder' }).click();
  await expect(popup).toHaveCount(0);
  expect(await saleReminders(user)).toMatchObject([{ show_id: show.id, minutes_before: 15, name: 'Member presale' }]);

  await moveSale(performanceId, moved);
  const fresh = await signIn(browser);
  await openPage(fresh, `/shows/${show.id}`);
  const again = fresh.getByTestId('sale-card');
  await expect(again).toContainText(`Sale moved from ${saleMoment(presale, PT)}`);
  await expect(again).toContainText('Your reminder now follows the new time.');
  await expect(again.locator('.al-when')).toHaveText(saleMoment(moved, PT));
  await expect(again.getByTestId('sale-remind')).toHaveText('Reminder on · Edit');
  await shoot(fresh, 'moved');

  // Nothing at the old time, one at the new one, and it doesn't name the show.
  const until = (at: Date, minutes: number) => `${at.getTime() - Date.now() - minutes * 60_000}ms`;
  await setClock(until(presale, 10));
  await runJob('push/deliver');
  expect(await pushesFor(show.id)).toHaveLength(0);
  await setClock(until(moved, 10));
  await runJob('push/deliver');
  await runJob('push/deliver');
  await expect.poll(() => pushesFor(show.id)).toMatchObject([{ status: 'done' }]);
  // The account may have another story's phone too.
  const mine = apple.received.filter((r) => r.token === phone);
  expect(mine).toHaveLength(1);
  expect(mine[0]!.body).not.toMatch(/North Coast|Independent/);
});

test('01C a reminder can be taken back', async ({ browser }) => {
  const [show] = (await storedShows(user)).filter((s) => s.headliner.startsWith('North Coast')).slice(-1);
  const page = await signIn(browser);
  await openPage(page, `/shows/${show!.id}`);
  await page.getByTestId('sale-remind').click();
  await page.getByRole('button', { name: 'Remove reminder' }).click();
  await expect(page.getByTestId('sale-remind')).toHaveText('Remind me');
  expect(await saleReminders(user)).toHaveLength(0);

  // Muting is for this show, and holds in the next browser too.
  await openPage(page, `/preferences/alerts?show=${show!.id}`);
  await page.getByRole('checkbox', { name: 'Mute this show', exact: true }).check();
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved')).toBeVisible();
  const fresh = await signIn(browser);
  await openPage(fresh, `/preferences/alerts?show=${show!.id}`);
  await expect(fresh.getByRole('checkbox', { name: 'Mute this show', exact: true })).toBeChecked();
});

test('01C a show that is off sale leads to the seller, then to resale', async ({ browser, request }) => {
  const artist = `Closed Door ${randomUUID().slice(0, 6)}`;
  const { venueId, performanceId } = await listConcert({
    artist, venue: `The Independent ${artist}`, day: addDays(today, 30), sales: [{ startsAt: presale }],
  });
  await call(request, 'venues.follow', { venueId });
  const page = await signIn(browser);
  await openPage(page, '/discover');
  const row = page.locator('.discover-row:visible', { hasText: artist });
  await row.getByRole('button', { name: /watch/i }).click();
  await expect(row.getByRole('button', { name: /watching/i })).toBeVisible();
  const stored = async () => (await storedShows(user)).filter((s) => s.headliner === artist);
  await expect.poll(async () => (await stored()).length).toBe(1);
  const [show] = await stored();
  await openPage(page, `/shows/${show!.id}`);
  const card = page.getByTestId('sale-card');
  await expect(card).toContainText('Next sale');
  await expect(card.getByTestId('sale-resale')).toHaveCount(0);

  await closeSales(performanceId);
  await openPage(page, `/shows/${show!.id}`);
  await expect(card).toContainText('Currently off sale');
  await expect(card.getByTestId('sale-official')).toHaveText('Check official seller');
  await shoot(page, 'off-sale');
  await card.getByTestId('sale-resale').click();
  await expect(page).toHaveURL(`/shows/${show!.id}/resale`);
  await expect(page.getByRole('link', { name: /StubHub/ })).toHaveAttribute('href', /^https:\/\/www\.stubhub\.com/);
});
