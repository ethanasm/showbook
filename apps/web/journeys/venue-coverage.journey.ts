import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { addDays } from '../../../packages/shared/src/utils/venue-time';
import { forgetDate, listProduction, listRun, savedPerformances, siteAnswered, storedShows, suggestionsBy, venueIdOf } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { baseUrl, openPage, runJob, setFault } from './stack.mjs';

/**
 * 01D: a venue's page says where its shows come from and since when, and keeps
 * them when its website stops answering. 01B: a run saved without a date gets
 * one only when its owner picks it or types it from a ticket.
 */

const user = PERSONAS.other_user;
const today = todayInTimeZone('America/Los_Angeles');
const night = addDays(today, 50);

test.afterEach(() => setFault('none', ''));

async function signIn(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: baseUrl, colorScheme: 'dark' });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(user), url: baseUrl, httpOnly: true, sameSite: 'Lax' },
  ]);
  return context.newPage();
}

async function call(request: APIRequestContext, procedure: string, json: object) {
  const answer = await request.post(`/api/trpc/${procedure}`, {
    headers: { authorization: `Bearer ${await mintSession(user)}`, cookie: `${SESSION_COOKIE}=` }, data: { json },
  });
  expect(answer.status(), await answer.text()).toBe(200);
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

test('01D a venue says where its shows come from, and a suggestion stays private', async ({ browser }) => {
  const title = `Come From Away ${randomUUID().slice(0, 6)}`;
  await listProduction(title, [`${night} 19:00`]);
  expect((await runJob('venues/read-listings')).state).toBe('completed');
  const venueId = await venueIdOf('Berkeley Playhouse');
  await siteAnswered('berkeley-playhouse', venueId);

  const page = await signIn(browser);
  await openPage(page, `/venues/${venueId}`);
  const card = page.getByTestId('venue-coverage');
  await expect(card).toContainText('Automatic updates');
  await expect(card).toContainText(/Official listing · Checked today at/);
  await expect(card).toContainText('Julia Morgan Theater');
  await expect(card.getByRole('link', { name: 'Official listings' })).toHaveAttribute('href', 'https://berkeleyplayhouse.org/shows/');
  await expect(page.getByTestId('venue-directions'), 'a room without an address is in the venue').toHaveAttribute('href', /destination=37\.86/);
  await card.getByTestId('coverage-follow').click();
  await expect(card.getByTestId('coverage-follow')).toHaveText('Following · Manage');
  await shoot(page, 'venue');

  await page.getByTestId('suggest-listing').click();
  const form = page.getByRole('dialog', { name: 'Suggest a listing' });
  await form.getByLabel('Official shows page').fill('berkeleyplayhouse');
  await form.getByRole('button', { name: 'Save suggestion' }).click();
  await expect(form).toContainText('Enter an official https page.');
  const url = 'https://berkeleyplayhouse.org/season';
  await form.getByLabel('Official shows page').fill(url);
  await shoot(page, 'suggest');
  await setFault('reject', 'venues.suggestListing');
  await form.getByRole('button', { name: 'Save suggestion' }).click();
  await expect(form.getByRole('alert')).toContainText('didn’t save');
  expect(await suggestionsBy(user)).toEqual([]);
  await expect(form.getByLabel('Official shows page')).toHaveValue(url);
  await form.getByRole('button', { name: 'Save suggestion' }).click();
  await expect(form).toHaveCount(0);
  expect(await suggestionsBy(user)).toEqual([{ venue_name: 'Berkeley Playhouse', url }]);

  // The site stops answering: what was listed stays, and the page says how old it is.
  await siteAnswered('berkeley-playhouse', venueId, 72);
  const fresh = await signIn(browser);
  await openPage(fresh, `/venues/${venueId}`);
  await expect(fresh.getByTestId('venue-coverage')).toContainText('Updates delayed');
  await expect(fresh.getByTestId('venue-coverage')).toContainText('Last good check');
  await expect(fresh.getByTestId('coverage-follow')).toHaveText('Following · Manage');
  await expect(fresh.getByTestId('suggest-listing')).toContainText('berkeleyplayhouse.org');
  await expect(fresh.getByRole('main')).toContainText(title);
  await shoot(fresh, 'venue-delayed');

  // Stopping asks first.
  await fresh.getByTestId('coverage-follow').click();
  await fresh.getByRole('button', { name: 'Keep following' }).click();
  await expect(fresh.getByTestId('coverage-follow')).toHaveText('Following · Manage');
  await fresh.getByTestId('coverage-follow').click();
  await fresh.getByRole('button', { name: 'Unfollow venue' }).click();
  await expect(fresh.getByTestId('coverage-follow')).toHaveText('Follow venue');
});

test('01B a run without a date gets the performance that is picked, and no other', async ({ browser, request }) => {
  const title = `Rent ${randomUUID().slice(0, 6)}`;
  await listProduction(title, [`${night} 19:00`, `${addDays(night, 1)} 13:00`, `${addDays(night, 1)} 19:00`]);
  expect((await runJob('venues/read-listings')).state).toBe('completed');
  await call(request, 'venues.follow', { venueId: await venueIdOf('Berkeley Playhouse') });
  const page = await signIn(browser);
  await openPage(page, '/discover');
  const row = page.locator('.discover-row:visible', { hasText: title });
  await row.getByRole('button', { name: /watch/i }).click();
  await page.getByTestId(`performance-${night}-19:00`).click();
  await expect.poll(async () => (await savedPerformances(user, title)).length).toBe(1);
  const [{ id }] = await savedPerformances(user, title);
  await row.getByRole('button', { name: /watch/i }).click();
  await page.getByTestId('performance-undecided').click();
  await expect.poll(() => savedPerformances(user, title)).toMatchObject([{ date: null, day: null }]);

  await openPage(page, `/shows/${id}`);
  const card = page.getByTestId('undated-card');
  await expect(card).toContainText('No performance selected');
  await expect(page.getByTestId('watch-card')).toHaveCount(0);
  await expect(page.getByText(/days to go/)).toHaveCount(0);
  await shoot(page, 'undated');
  await card.getByTestId('pick-performance').click();
  const choices = page.getByTestId('undated-choices');
  await expect(choices.getByTestId(/^performance-\d/)).toHaveCount(3);
  await shoot(page, 'undated-choices');
  await setFault('reject', 'sales.setDate');
  await choices.getByTestId(`performance-${addDays(night, 1)}-13:00`).click();
  await expect(choices.getByRole('alert')).toContainText('didn’t save');
  expect(await savedPerformances(user, title)).toMatchObject([{ date: null, day: null }]);
  await choices.getByTestId(`performance-${addDays(night, 1)}-13:00`).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Private calendar/ }), 'the page knows its night at once').toBeVisible();
  expect(await savedPerformances(user, title)).toMatchObject([
    { id, state: 'watching', date: addDays(night, 1), day: addDays(night, 1), time: '13:00' },
  ]);
  const fresh = await signIn(browser);
  await openPage(fresh, `/shows/${id}`);
  await expect(fresh.getByTestId('show-hero')).toContainText('1 PM');
  await expect(fresh.getByTestId('show-hero'), 'a room inside the venue is not another place').toContainText('Berkeley Playhouse · Berkeley');
  await expect(fresh.getByTestId('show-presenter')).toHaveCount(0);
  await expect(fresh.getByTestId('undated-card')).toHaveCount(0);
});

test('01D 01B a run on another stage has no date until one is typed, and keeps its stage', async ({ browser, request }) => {
  const title = `Perfect Daughter ${randomUUID().slice(0, 6)}`;
  const [start, end] = [addDays(today, 1), addDays(today, 80)];
  const soon = addDays(today, 1);
  await listRun(title, { start, end, room: 'Creativity Theater', address: '221 4th Street' });
  expect((await runJob('venues/read-listings')).state).toBe('completed');
  const venueId = await venueIdOf('San Francisco Playhouse');
  await siteAnswered('sf-playhouse', venueId, 0, { url: 'https://sfplayhouse.org/', level: 'productions' });
  await call(request, 'venues.follow', { venueId });

  const page = await signIn(browser);
  await openPage(page, `/venues/${venueId}`);
  const card = page.getByTestId('venue-coverage');
  await expect(card).toContainText('Production listings');
  await expect(card).toContainText('Creativity Theater · San Francisco');
  await expect(page.getByTestId('venue-directions')).toHaveAttribute('href', /destination=Creativity\+Theater%2C\+221\+4th\+Street%2C\+San\+Francisco$/);
  await shoot(page, 'venue-runs');

  await openPage(page, '/discover');
  const row = page.locator('.discover-row:visible', { hasText: title });
  await expect(row).toContainText('Creativity Theater');
  await expect(row).not.toContainText(/performance|dates/);
  await shoot(page, 'discover-run');
  await row.getByRole('button', { name: /watch/i }).click();
  await expect.poll(() => savedPerformances(user, title)).toMatchObject([{ state: 'watching', date: null, day: null }]);
  const [{ id }] = await savedPerformances(user, title);

  await openPage(page, `/shows/${id}`);
  const undated = page.getByTestId('undated-card');
  await expect(undated).toContainText('No performance selected');
  await expect(undated).toContainText('Creativity Theater · 221 4th Street');
  await expect(page.getByText(/days to go/)).toHaveCount(0);
  await expect(page.getByTestId('show-hero'), 'the ticket says when it runs').toContainText(' – ');
  await shoot(page, 'undated-run');
  await undated.getByTestId('pick-performance').click();
  const form = page.getByTestId('undated-form');
  await expect(form).toContainText('Only run dates are available.');
  await form.getByLabel('Date').fill(addDays(end, 1));
  await form.getByLabel(/^Start/).fill('19:30');
  await form.getByRole('button', { name: 'Confirm date' }).click();
  await expect(form.getByRole('alert')).toContainText('Choose a date inside this run.');
  await form.getByLabel('Date').fill(soon);
  await form.getByRole('button', { name: 'Confirm date' }).click();
  await expect(undated).toHaveCount(0);
  expect(await savedPerformances(user, title)).toMatchObject([{ id, state: 'watching', date: soon, day: null }]);

  // The next morning's read changes nothing about it.
  expect((await runJob('venues/read-listings')).state).toBe('completed');
  const fresh = await signIn(browser);
  await openPage(fresh, `/shows/${id}`);
  await expect(fresh.getByTestId('show-hero')).toContainText('7:30 PM');

  // With a ticket, every screen sends its holder to the stage, and names who presents it once.
  await call(request, 'shows.updateState', { showId: id, newState: 'ticketed', seat: 'GA', ticketCount: 2 });
  const calendar = async () => (await (await fresh.request.get(`/api/shows/${id}/ical`)).text()).replace(/\r\n /g, '');
  const main = fresh.getByRole('main');
  await openPage(fresh, '/home');
  const onHome = main.locator('.sp-hero, .hm-row').filter({ hasText: title });
  await expect(onHome).toContainText('Creativity Theater · San Francisco');
  await shoot(fresh, 'room-home');
  await openPage(fresh, '/shows?view=upcoming');
  const inList = main.locator('.show-row').filter({ hasText: title });
  await expect(inList).toContainText('Creativity Theater');
  await expect(inList).not.toContainText('Playhouse');
  await shoot(fresh, 'room-list');
  await openPage(fresh, `/shows/${id}`);
  const hero = main.getByTestId('show-hero');
  await expect(hero).toContainText('Creativity Theater · San Francisco');
  await expect(hero.getByTestId('show-presenter')).toHaveText('Presented by San Francisco Playhouse');
  await expect(hero.getByRole('link', { name: 'San Francisco Playhouse' })).toHaveAttribute('href', `/venues/${venueId}`);
  await expect(main.getByTestId('venue-row')).toContainText('Presenter');
  await shoot(fresh, 'room-show');
  expect(await calendar()).toMatch(new RegExp(`^SUMMARY:${title} @ Creativity Theater\\r?$`, 'm'));
  expect(await calendar()).toContain('LOCATION:Creativity Theater\\, 221 4th Street\\, San Francisco');

  // On the map, the presenter's pin has the show at its own address and not this one.
  const atHome = `Into the Woods ${title.slice(-6)}`;
  await listRun(atHome, { start, end });
  expect((await runJob('venues/read-listings')).state).toBe('completed');
  await openPage(fresh, '/discover');
  await main.locator('.discover-row:visible', { hasText: atHome }).getByRole('button', { name: /watch/i }).click();
  await expect.poll(async () => (await savedPerformances(user, atHome)).length).toBe(1);
  const [{ id: homeId }] = await savedPerformances(user, atHome);
  await call(request, 'sales.setDate', { showId: homeId, choice: { date: soon, time: '20:00' } });
  const note = main.getByTestId('map-off');
  const pin = main.getByLabel('Selected venue');
  for (const [width, height] of [[1280, 900], [390, 844]] as const) {
    await fresh.setViewportSize({ width, height });
    await openPage(fresh, `/map?venue=${venueId}`);
    await expect(pin).toContainText('San Francisco Playhouse');
    await expect(pin).toContainText(atHome);
    await expect(pin).not.toContainText(title);
    await expect(note).toHaveText(`${title} is at Creativity Theater, which isn’t on the map.`);
    if (process.env.ALERT_SHOTS) await fresh.screenshot({ path: `${process.env.ALERT_SHOTS}/map-${width}.png`, animations: 'disabled' });
  }
  await fresh.setViewportSize({ width: 1280, height: 900 });
  await main.getByRole('button', { name: 'Upcoming', exact: true }).click();
  await expect(note).toContainText(title);
  await main.getByRole('button', { name: 'Discoverable' }).click();
  await expect(note).toContainText('Creativity Theater, which isn’t on the map.');
  await main.getByRole('button', { name: 'Upcoming', exact: true }).click();
  await note.getByRole('link').click();
  await expect(fresh).toHaveURL(new RegExp(`/shows/${id}$`));

  // Moved by hand: the old stage goes with the old venue.
  await call(request, 'shows.update', {
    showId: id, kind: 'theatre', date: soon, hasTickets: true, productionName: title, headliner: { name: title },
    venue: { name: `Other Hall ${title.slice(-6)}`, city: 'San Francisco', country: 'US' },
  });
  await openPage(fresh, `/shows/${id}`);
  await expect(hero).toContainText('Other Hall');
  await expect(hero).not.toContainText('Creativity');
  await expect(hero.getByTestId('show-presenter')).toHaveCount(0);
  expect(await calendar()).not.toContain('Creativity');
  await openPage(fresh, `/map?venue=${venueId}`);
  await expect(pin).toContainText(atHome);
  await expect(note).toHaveCount(0);
});

test('01B a date typed from a ticket is kept', async ({ browser, request }) => {
  const headliner = `Perfect Daughter ${randomUUID().slice(0, 6)}`;
  const id = randomUUID();
  await call(request, 'shows.create', {
    id, kind: 'theatre', date: night, hasTickets: false, clientToday: today,
    headliner: { name: headliner }, venue: { name: `Creativity Theater ${headliner.slice(-6)}`, city: 'San Francisco', country: 'US' },
  });
  await forgetDate(user, id);
  const stored = async () => (await storedShows(user)).find((s) => s.id === id);
  const page = await signIn(browser);
  await openPage(page, `/shows/${id}`);
  await page.getByTestId('pick-performance').click();
  const form = page.getByTestId('undated-form');
  await expect(form).toContainText('No dates are published.');
  await form.getByRole('button', { name: 'Confirm date' }).click();
  await expect(form.getByRole('alert')).toContainText('Enter a confirmed date and time.');
  await form.getByLabel('Date').fill(addDays(today, -3));
  await form.getByLabel(/^Start/).fill('19:30');
  await form.getByRole('button', { name: 'Confirm date' }).click();
  await expect(form.getByRole('alert')).toContainText('That time has passed.');
  expect((await stored())?.date).toBeNull();
  await form.getByLabel('Date').fill(night);
  await shoot(page, 'undated-typed');
  await setFault('reject', 'sales.setDate');
  await form.getByRole('button', { name: 'Confirm date' }).click();
  await expect(form.getByRole('alert')).toContainText('didn’t save');
  await expect(form.getByLabel('Date')).toHaveValue(night);
  await form.getByRole('button', { name: 'Confirm date' }).click();
  await expect(form).toHaveCount(0);
  expect(await stored()).toMatchObject({ date: night, state: 'watching' });
  const fresh = await signIn(browser);
  await openPage(fresh, `/shows/${id}`);
  await expect(fresh.getByTestId('show-hero')).toContainText('7:30 PM');
});
