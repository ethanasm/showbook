import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { addDays, instantInZone } from '../../../packages/shared/src/utils/venue-time';
import { standInForApple } from './apple.mjs';
import { followedForAMonth, listConcert, noticesFor, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { baseUrl, openPage, runJob, setClock, setFault } from './stack.mjs';

/**
 * R1, step 2 (01C): they watch the Friday of an artist they follow, at a venue
 * they follow. Saturday is added. That is one piece of news, which leads to
 * Saturday and leaves Friday as it was.
 */

const user = PERSONAS.other_user;
const PT = 'America/Los_Angeles';
const today = todayInTimeZone(PT);
const tomorrow = addDays(today, 1);

const phone = 'ef'.repeat(32);
const apple = standInForApple();
test.beforeAll(apple.listen);
test.afterAll(apple.close);
test.afterEach(async () => {
  await setFault('none', '');
  await setClock('0');
});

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

test('01C a night that is added is one alert, and it leads to that night', async ({ browser, request }) => {
  const tag = randomUUID().slice(0, 6);
  const artist = `North Coast ${tag}`;
  const venue = `The Independent ${tag}`;
  // A Friday five to six weeks out.
  const friday = [...Array(7).keys()].map((i) => addDays(today, 36 + i)).find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 5)!;
  const { venueId, performerId } = await listConcert({ artist, venue, day: friday, seenDaysAgo: 20 });
  const call = async (procedure: string, json: object) => {
    const answer = await request.post(`/api/trpc/${procedure}`, {
      headers: { authorization: `Bearer ${await mintSession(user)}`, cookie: `${SESSION_COOKIE}=` }, data: { json },
    });
    expect(answer.status(), await answer.text()).toBe(200);
  };
  await call('venues.follow', { venueId });
  await call('performers.follow', { performerId });
  await call('push.register', { installationId: randomUUID(), token: phone, sandbox: true });
  await followedForAMonth(user);

  const page = await signIn(browser);
  const stored = async () => (await storedShows(user)).filter((s) => s.headliner === artist).map((s) => ({ id: s.id, date: String(s.date) }));
  await openPage(page, '/discover');
  await page.locator('.discover-row:visible', { hasText: artist }).getByRole('button', { name: /watch/i }).click();
  await expect.poll(async () => (await stored()).length).toBe(1);
  const before = await stored();

  const saturday = addDays(friday, 1);
  const added = await listConcert({
    artist, venue, day: saturday, sales: [{ name: 'Member presale', startsAt: instantInZone(addDays(today, 2), '10:00', PT) }],
  });
  // The next morning, and the one after that.
  await setClock(`${instantInZone(tomorrow, '08:30', PT).getTime() - Date.now()}ms`);
  await runJob('notices/find');
  await runJob('notices/find');
  const notices = await noticesFor(user, artist);
  expect(notices).toMatchObject([{ kind: 'added_night', reasons: ['artist', 'venue'], dates: [saturday] }]);
  await runJob('push/deliver');
  await runJob('push/deliver');
  const sent = () => apple.received.filter((r) => r.token === phone && r.body.includes('/notice/'));
  await expect.poll(() => sent().length).toBe(1);
  expect(sent()[0]!.body).toContain(`/notice/${notices[0]!.id}`);
  expect(sent()[0]!.body).not.toMatch(/North Coast|Independent|Saturday/);

  await openPage(page, `/notices/${notices[0]!.id}`);
  // For a moment React also keeps a hidden copy of the streamed page.
  const card = page.getByTestId('notice');
  await expect(card.getByRole('heading')).toHaveText(`${artist} added Saturday`);
  await expect(card).toContainText('8 PM PT');
  await expect(card).toContainText('Member presale tomorrow');
  await expect(card).toContainText('Your Friday watch stays separate.');
  await expect(card).toContainText('One match · You follow the artist and venue.');
  await shoot(page, 'notice');

  // The show can't be read, however often the page tries by itself.
  for (let i = 0; i < 12; i++) await setFault('reject', 'discover.one');
  await card.getByRole('link', { name: 'See Saturday' }).click();
  const found = page.getByTestId('discover-from-alert');
  await expect(found).toContainText('Couldn’t load the show from your alert.', { timeout: 30_000 });
  await shoot(page, 'from-alert-failed');
  await setFault('none', '');
  await found.getByRole('button', { name: 'Try again' }).click();
  await expect(found).toContainText(artist);
  await expect(found.locator('.discover-row')).toHaveCount(1);
  await shoot(page, 'from-alert');
  await setFault('reject', 'discover.watchlist');
  await found.getByRole('button', { name: /^watch/i }).click();
  await expect(page.locator('[data-sonner-toast]').first()).toBeVisible();
  expect(await stored()).toEqual(before);
  await found.getByRole('button', { name: /^watch/i }).click();
  await expect(found.getByRole('button', { name: /watching/i })).toBeVisible();
  await expect.poll(async () => (await stored()).map((s) => s.date).sort()).toEqual([friday, saturday]);
  expect(await stored()).toContainEqual(before[0]);

  // Somewhere else, the alert now leads to what they saved. Nobody else can read it.
  const fresh = await signIn(browser);
  await openPage(fresh, `/notices/${notices[0]!.id}`);
  const saved = (await stored()).find((s) => s.date === saturday)!;
  await expect(fresh.getByTestId('notice-open')).toHaveAttribute('href', `/shows/${saved.id}`);
  expect(added.venueId).toBe(venueId);
  await runJob('notices/find');
  expect(await noticesFor(user, artist)).toHaveLength(1);

  await openPage(fresh, `/notices/${randomUUID()}`);
  await expect(fresh.getByTestId('notice')).toContainText('This alert isn’t available.');
});
