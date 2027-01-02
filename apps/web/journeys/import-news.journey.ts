import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { addDays } from '../../../packages/shared/src/utils/venue-time';
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { deliverEmail, modelAnswers } from './stack.mjs';

/**
 * 02B: a presale with a private code, then a venue's message about the doors,
 * forwarded for a show that is saved. Each is asked about first, kept on that
 * show, and there again in a browser that hasn't seen it.
 */

const fan = PERSONAS.lifetime_user;
const shots = process.env.IMPORT_SHOTS;
const CODE = 'NC-7QX4-HELLO';
const months = 'January February March April May June July August September October November December'.split(' ');
const written = (iso: string) => `${months[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8))}, ${iso.slice(0, 4)}`;

test.afterEach(() => modelAnswers(null));

test('02B a presale code stays private, and the doors change only as the person says', async ({ browser, baseURL, request }) => {
  const title = shots ? 'North Coast' : `Band ${randomUUID().slice(0, 8)}`;
  const today = todayInTimeZone('America/Los_Angeles');
  const [date, opens, closes] = [addDays(today, 60), addDays(today, 20), addDays(today, 21)];
  const headers = { authorization: `Bearer ${await mintSession(fan)}`, cookie: `${SESSION_COOKIE}=` };
  const call = async (procedure: string, json: object = {}) => {
    const answer = await request.post(`/api/trpc/${procedure}`, { headers, data: { json } });
    expect(answer.status(), await answer.text()).toBe(200);
    return (await answer.json()).result.data.json;
  };
  const read = async (path: string) => (await request.get(`/api/trpc/${path}`, { headers })).text();
  const session = async (): Promise<Page> => {
    const context = await browser.newContext({ baseURL });
    await context.addCookies([
      { name: SESSION_COOKIE, value: await mintSession(fan), url: baseURL!, httpOnly: true, sameSite: 'Lax' },
    ]);
    return context.newPage();
  };
  const shoot = async (page: Page, name: string) => {
    if (!shots) return;
    for (const [size, width, height] of [['desktop', 1440, 960], ['phone', 390, 844], ['ipad', 820, 1180]] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${shots}/${size}-${name}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };
  const showId = randomUUID();
  await call('shows.create', {
    id: showId, kind: 'concert', headliner: { name: title }, venue: { name: 'The Independent', city: 'San Francisco', country: 'US' },
    date, notes: 'Ask Sam to come.', hasTickets: false, sourceRefs: { startTime: '20:00' },
  });
  const stored = async () => (await storedShows(fan)).find((s) => s.id === showId);
  const before = await stored();
  const { address } = await call('emailForwarding.enable');
  const forward = async (subject: string, body: string, answer: object) => {
    modelAnswers({
      headliner: title, production_name: null, venue_name: 'The Independent', venue_city: 'San Francisco', date, time: null,
      link: null, confidence: 'high', ...answer,
    });
    await deliverEmail(address, { subject, body, id: randomUUID() });
  };
  const open = async (page: Page, name: RegExp) => {
    await page.goto('/preferences#email-forwarding');
    await page.getByRole('link', { name }).first().click();
  };

  await forward(
    `${title} presale`,
    `${title} plays The Independent in San Francisco on ${written(date)}.\nThe Member presale opens ${written(opens)} at 10:00 AM PT and ends ${written(closes)} at 6:00 PM PT.\nYour access code is ${CODE}`,
    { kind: 'sale', program: 'Member presale', code: CODE, opens_date: opens, opens_time: '10:00', closes_date: closes, closes_time: '18:00', time_zone: 'PT' },
  );
  const page = await session();
  await open(page, /Review presale/);
  await expect(page.getByRole('heading', { name: 'Private presale' })).toBeVisible();
  await expect(page.getByText('10 AM PT')).toBeVisible();
  // In no page and no list until it is asked for.
  expect(await page.content()).not.toContain(CODE);
  expect(await read('emailForwarding.pending')).not.toContain(CODE);
  await shoot(page, 'presale');
  await page.getByRole('button', { name: 'Reveal' }).click();
  await expect(page.getByText(CODE)).toBeVisible();
  await page.getByRole('button', { name: 'Hide' }).click();
  await expect(page.getByText(CODE)).toHaveCount(0);
  await page.getByRole('button', { name: 'Save privately' }).click();
  await page.waitForURL(`**/shows/${showId}`);
  const kept = await read(`emailForwarding.newsOfShow?input=${encodeURIComponent(JSON.stringify({ json: { showId } }))}`);
  expect(kept).toContain('Member presale');
  expect(kept).not.toContain(CODE);

  const info = (doors: string, clock: string, entrance: string) => forward(
    'Know before you go',
    `${title} at The Independent, ${written(date)}.\nDoors open at ${clock}.\nPlease use the ${entrance}.\nClear bags only.`,
    { kind: 'info', doors_time: doors, entrance, instructions: ['Clear bags only.'] },
  );
  await info('18:30', '6:30 PM', 'main entrance');
  await open(page, /Review venue message/);
  await expect(page.getByRole('heading', { name: 'New venue email' })).toBeVisible();
  await shoot(page, 'venue');
  await page.getByRole('button', { name: 'Save instructions' }).click();
  await page.waitForURL(`**/shows/${showId}`);

  // Later the doors move. Nothing is picked for the person, in a browser that is new to all this.
  await info('18:15', '6:15 PM', 'south lobby');
  const other = await session();
  await open(other, /Review venue message/);
  await expect(other.getByRole('heading', { name: 'Your entry has changed' })).toBeVisible();
  await expect(other.getByText('The show still starts at 8 PM', { exact: false })).toBeVisible();
  const update = other.getByRole('button', { name: 'Update plan' });
  await expect(update).toBeDisabled();
  await other.getByText('Keep your saved time').click();
  await expect(other.getByLabel('Entrance')).toHaveValue('South lobby');
  await shoot(other, 'entry');
  await update.click();
  await other.waitForURL(`**/shows/${showId}`);
  const now = JSON.parse(await read(`emailForwarding.newsOfShow?input=${encodeURIComponent(JSON.stringify({ json: { showId } }))}`)).result.data.json;
  const entry = now.find((n: { update: { kind: string } }) => n.update.kind === 'info');
  expect(entry.update).toMatchObject({ doors: '18:30', entrance: 'South lobby', instructions: ['Clear bags only.'] });
  expect(now).toHaveLength(2);
  // The show itself is as it was: still watched, same day, same note.
  expect(await stored()).toMatchObject({ state: before!.state, date: before!.date, notes: before!.notes, seat: before!.seat });
});
