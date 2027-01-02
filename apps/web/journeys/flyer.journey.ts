import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { addDays } from '../../../packages/shared/src/utils/venue-time';
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { forgetDate, listPerformance, savedPerformances, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { modelAnswers, setFault } from './stack.mjs';

/**
 * 02B, R3: a flyer for two cities and a run that is watched with no date.
 * The missing year is asked, looking and cancelling save nothing, and the run
 * only gets the listed night because the person says so.
 */

const fan = PERSONAS.lifetime_user;
const shots = process.env.IMPORT_SHOTS;

test.afterEach(() => modelAnswers(null));

test('R3 a flyer asks for what it leaves out, and a listing goes on the saved run only when told to', async ({ browser, baseURL, request }) => {
  const title = shots ? 'Rent' : `Rent ${randomUUID().slice(0, 8)}`;
  const day = addDays(todayInTimeZone('America/Los_Angeles'), 63);
  const [year, month, date] = day.split('-') as [string, string, string];
  const headers = { authorization: `Bearer ${await mintSession(fan)}`, cookie: `${SESSION_COOKIE}=` };
  const runId = randomUUID();
  const made = await request.post('/api/trpc/shows.create', {
    headers,
    data: {
      json: {
        id: runId, kind: 'theatre', headliner: { name: title }, productionName: title, hasTickets: false, date: day,
        venue: { name: 'SF Playhouse', city: 'San Francisco' }, notes: 'Ask Jules about the run.',
      },
    },
  });
  expect(made.status(), await made.text()).toBe(200);
  await forgetDate(fan, runId);
  const mine = async () => (await savedPerformances(fan, title)).map((row) => ({ ...row }));
  const before = await mine();
  expect(before).toEqual([{ id: runId, state: 'watching', date: null, day: null, time: null }]);

  const context = await browser.newContext({ baseURL });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(fan), url: baseURL!, httpOnly: true, sameSite: 'Lax' },
  ]);
  const page = await context.newPage();
  // A picture of a poster, drawn here.
  await page.setContent(`<body style="margin:0;background:#1a0508;color:#ffd166;font:800 130px sans-serif;padding:60px">
    RENT<p style="font-size:34px;color:#fff">San Francisco, Brava Theater Center, ${month}/${date}<br>Oakland, Oakland Theater, ${month}/${date}</p>`);
  const poster = { name: 'poster.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 900, height: 620 } }) };
  const shoot = async (name: string) => {
    if (!shots) return;
    for (const [size, width, height] of [['desktop', 1440, 960], ['phone', 390, 844], ['ipad', 820, 1180]] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `${shots}/${size}-${name}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const scan = () => page.getByTestId('flyer-file').setInputFiles(poster);

  await page.goto('/add/flyer');
  await shoot('scan');
  // The reader is down: the photo stays, and by hand is always there.
  modelAnswers('down');
  await scan();
  await page.getByRole('button', { name: 'Yes, use AI' }).click();
  await expect(page.getByText('The reader didn’t answer.', { exact: false })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'Enter details by hand' })).toBeVisible();
  const stop = (city: string, venue: string) => ({ month_day: `${month}-${date}`, year: null, time: null, venue, city });
  modelAnswers({
    title, kind: 'theatre', link: null,
    stops: [stop('San Francisco', 'Brava Theater Center'), stop('Oakland', 'Oakland Theater')],
  });
  await page.getByRole('button', { name: /Try again/ }).click();

  await expect(page.getByRole('heading', { name: 'Check the flyer' })).toBeVisible();
  const place = page.getByLabel('City and date');
  await expect(place).toHaveValue('');
  await place.selectOption({ index: 2 });
  await expect(page.getByLabel('Actual venue')).toHaveValue('Oakland Theater');
  await place.selectOption({ index: 1 });
  await button('Review watch').click();
  await expect(page.getByText('Enter a four-digit year.')).toBeVisible();
  await page.getByLabel('Year').fill(year);
  await shoot('check');
  await button('Cancel').click();
  await expect(page.getByRole('heading', { name: 'Scan a flyer' })).toBeVisible();
  expect(await mine()).toEqual(before);

  await scan();
  await place.selectOption({ index: 1 });
  await page.getByLabel('Year').fill(year);
  await button('Review watch').click();
  await expect(page.getByText('Ask Jules about the run.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wait for a confirmed time?' })).toBeVisible();
  await expect(button('Link to saved run')).toHaveCount(0);
  await shoot('wait');

  // A listing turns up while the page is open.
  await listPerformance(title, 'Brava Theater Center', `${day} 19:30`);
  await button('Check for a listing again').click();
  await expect(page.getByRole('heading', { name: 'Link this performance?' })).toBeVisible();
  await expect(page.getByText('7:30 PM', { exact: false }).first()).toBeVisible();
  await shoot('link');
  expect(await mine()).toEqual(before);

  // It is saved but the answer gets lost. Trying again finds it done.
  await setFault('drop-ack', 'enrichment.linkFlyer');
  await button('Link to saved run').click();
  await expect(page.getByText('We couldn’t tell whether that saved.', { exact: false }).or(page.getByRole('heading', { name: 'You have this show' })).first()).toBeVisible();
  const linked = [{ id: runId, state: 'watching', date: day, day, time: '19:30' }];
  expect(await mine()).toEqual(linked);
  await page.goto(`/shows/${runId}`);
  await page.getByRole('tab', { name: /Notes/ }).click();
  await expect(page.getByText('Ask Jules about the run.').first()).toBeVisible();

  // The same flyer again changes nothing.
  await page.goto('/add/flyer');
  await scan();
  await place.selectOption({ index: 1 });
  await page.getByLabel('Year').fill(year);
  await button('Review watch').click();
  await expect(page.getByText('Already watching')).toBeVisible();
  await shoot('saved');
  await button('Keep watching').click();
  await page.waitForURL(`**/shows/${runId}`);

  // The other city is a show of its own, saved once even when its first answer is lost.
  await page.goto('/add/flyer');
  await scan();
  await place.selectOption({ index: 2 });
  await page.getByLabel('Year').fill(year);
  await button('Review watch').click();
  await expect(page.getByRole('heading', { name: 'Create a new watch' })).toBeVisible();
  await shoot('new');
  await setFault('drop-ack', 'shows.create');
  await button('Save new watch').click();
  await expect(page.getByText('We couldn’t tell whether that saved.', { exact: false })).toBeVisible();
  await button('Save new watch').click();
  await page.waitForURL(/\/shows\/[0-9a-f-]{36}$/);
  const ids = (await mine()).map((show) => show.id);
  const all = (await storedShows(fan)).filter((show) => ids.includes(show.id));
  expect(all).toHaveLength(2);
  expect(all.map((show) => [show.venue, show.state, show.notes])).toEqual([
    ['Brava Theater Center', 'watching', 'Ask Jules about the run.'],
    ['Oakland Theater', 'watching', null],
  ]);
  await context.close();
});
