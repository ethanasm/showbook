import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { addDays } from '../../../packages/shared/src/utils/venue-time';
import { activeFollows, listConcert, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { baseUrl, openPage, setFault } from './stack.mjs';

/**
 * 01D on the free plan: one venue and three artists are followed at a time.
 * Following one more asks which gives way, and no saved show goes with it.
 */

const user = PERSONAS.race_user;
const day = addDays(todayInTimeZone('America/Los_Angeles'), 30);

test.afterEach(() => setFault('none', ''));

async function signIn(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: baseUrl, colorScheme: 'dark' });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(user), url: baseUrl, httpOnly: true, sameSite: 'Lax' },
  ]);
  return context.newPage();
}

async function shoot(page: Page, name: string) {
  if (process.env.ALERT_SHOTS) await page.screenshot({ path: `${process.env.ALERT_SHOTS}/web-${name}.png` });
}

test('01D one more venue or artist than the plan keeps takes the place of another', async ({ browser, request }) => {
  const tag = randomUUID().slice(0, 6);
  const post = async (procedure: string, json: object) => {
    const answer = await request.post(`/api/trpc/${procedure}`, {
      headers: { authorization: `Bearer ${await mintSession(user)}`, cookie: `${SESSION_COOKIE}=` }, data: { json },
    });
    expect(answer.status(), await answer.text()).toBe(200);
  };
  const names = ['Ada', 'Bea', 'Cleo', 'Dot'].map((name) => `${name} ${tag}`);
  const rooms = [`The Independent ${tag}`, `The Chapel ${tag}`];
  const listed: { performerId: string; venueId: string }[] = [];
  for (const [i, artist] of names.entries()) listed.push(await listConcert({ artist, venue: rooms[i % 2]!, day }));
  await post('venues.follow', { venueId: listed[0]!.venueId });
  for (const { performerId } of listed.slice(0, 3)) await post('performers.follow', { performerId });
  const before = [...names.slice(0, 3), rooms[0]!].sort();
  expect((await activeFollows(user)).sort()).toEqual(before);
  await post('shows.create', {
    id: randomUUID(), kind: 'concert', date: day, hasTickets: false, headliner: { name: names[0] },
    venue: { name: rooms[0], city: 'San Francisco', country: 'US' },
  });
  const shows = (await storedShows(user)).length;

  const page = await signIn(browser);
  await openPage(page, `/venues/${listed[1]!.venueId}`);
  await expect(page.getByTestId('venue-coverage')).toContainText('1 of 1 venue in use');
  await page.getByTestId('coverage-follow').click();
  const limit = page.getByRole('dialog', { name: 'Venue limit reached' });
  await expect(limit).toContainText(`Keep following ${rooms[0]} or switch to ${rooms[1]}. Your shows stay saved.`);
  await shoot(page, 'follow-limit');
  await limit.getByRole('button', { name: `Keep ${rooms[0]}` }).click();
  await expect(limit).toHaveCount(0);
  expect((await activeFollows(user)).sort()).toEqual(before);

  await page.getByTestId('coverage-follow').click();
  await expect(limit).toBeVisible();
  await setFault('reject', 'venues.follow');
  await limit.getByRole('button', { name: 'Switch venue' }).click();
  await expect(limit.getByRole('alert')).toContainText('Nothing has changed');
  expect((await activeFollows(user)).sort()).toEqual(before);
  await limit.getByRole('button', { name: 'Switch venue' }).click();
  await expect(limit).toHaveCount(0);
  await expect(page.getByTestId('coverage-follow')).toHaveText('Following · Manage');
  expect((await activeFollows(user)).sort()).toEqual([...names.slice(0, 3), rooms[1]!].sort());

  await openPage(page, `/artists/${listed[3]!.performerId}`);
  await page.getByRole('button', { name: /^follow/i }).first().click();
  const artists = page.getByRole('dialog', { name: 'Artist limit reached' });
  await expect(artists.getByRole('radio')).toHaveCount(3);
  await expect(artists.getByRole('button', { name: 'Switch artist' })).toBeDisabled();
  await artists.getByLabel(names[1]!).check();
  await shoot(page, 'follow-limit-artists');
  await artists.getByRole('button', { name: 'Switch artist' }).click();
  await expect(artists).toHaveCount(0);

  const fresh = await signIn(browser);
  await openPage(fresh, `/venues/${listed[1]!.venueId}`);
  await expect(fresh.getByTestId('coverage-follow')).toHaveText('Following · Manage');
  expect((await activeFollows(user)).sort()).toEqual([names[0]!, names[2]!, names[3]!, rooms[1]!].sort());
  expect(await storedShows(user)).toHaveLength(shows);
});
