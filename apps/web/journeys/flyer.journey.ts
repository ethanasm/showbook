import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { addDays } from '../../../packages/shared/src/utils/venue-time';
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { forgetDate, listPerformance, savedPerformances, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { modelAnswers, openPage, setFault } from './stack.mjs';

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

  await openPage(page, '/add/flyer');
  await shoot('scan');
  // A file that is no picture is refused here, before anything is asked or sent.
  await page.getByTestId('flyer-file').setInputFiles({ name: 'poster.heic', mimeType: 'image/heic', buffer: Buffer.from('no picture') });
  await expect(page.getByText('This photo can’t be used.', { exact: false })).toBeVisible();
  // The reader is down: the photo stays, and by hand is always there.
  modelAnswers('down');
  await scan();
  await page.getByRole('button', { name: 'Yes, use AI' }).click();
  await expect(page.getByText('The reader didn’t answer.', { exact: false })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Enter details by hand' })).toBeVisible();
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
  await openPage(page, `/shows/${runId}`);
  await page.getByRole('tab', { name: /Notes/ }).click();
  await expect(page.getByText('Ask Jules about the run.').first()).toBeVisible();

  // The same flyer again changes nothing.
  await openPage(page, '/add/flyer');
  await scan();
  await place.selectOption({ index: 1 });
  await page.getByLabel('Year').fill(year);
  await button('Review watch').click();
  await expect(page.getByText('Already watching')).toBeVisible();
  await shoot('saved');
  await button('Keep watching').click();
  await page.waitForURL(`**/shows/${runId}`);

  // The other city is a show of its own, saved once even when its first answer is lost.
  await openPage(page, '/add/flyer');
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

test('R3 with two saved runs, the person says which one the listing is for', async ({ browser, baseURL, request }) => {
  const title = `Hair ${randomUUID().slice(0, 8)}`;
  const day = addDays(todayInTimeZone('America/Los_Angeles'), 70);
  const headers = { authorization: `Bearer ${await mintSession(fan)}`, cookie: `${SESSION_COOKIE}=` };
  const ids = [randomUUID(), randomUUID()];
  for (const [i, id] of ids.entries()) {
    const made = await request.post('/api/trpc/shows.create', {
      headers,
      data: {
        json: {
          id, kind: 'theatre', headliner: { name: title }, productionName: title, hasTickets: false, date: addDays(day, i),
          venue: { name: 'SF Playhouse', city: 'San Francisco' }, notes: `Run ${i + 1}`,
        },
      },
    });
    expect(made.status(), await made.text()).toBe(200);
    await forgetDate(fan, id);
  }
  await listPerformance(title, 'Brava Theater Center', `${day} 19:30`);
  modelAnswers({
    title, kind: 'concert', link: null,
    stops: [{ month_day: day.slice(5), year: day.slice(0, 4), time: null, venue: 'Brava Theater Center', city: 'San Francisco' }],
  });
  const context = await browser.newContext({ baseURL });
  await context.addCookies([{ name: SESSION_COOKIE, value: await mintSession(fan), url: baseURL!, httpOnly: true, sameSite: 'Lax' }]);
  const page = await context.newPage();
  await openPage(page, '/add/flyer');
  await page.getByTestId('flyer-file').setInputFiles({ name: 'poster.png', mimeType: 'image/png', buffer: await page.screenshot() });
  const check = page.getByRole('heading', { name: 'Check the flyer' });
  const yes = page.getByRole('button', { name: 'Yes, use AI' });
  await expect(check.or(yes)).toBeVisible();
  if (await yes.isVisible()) await yes.click();
  // What was read wrong can be put right.
  await expect(check).toBeVisible();
  await page.getByLabel('Kind').selectOption('theatre');
  await page.getByRole('button', { name: 'Review watch', exact: true }).click();
  const link = page.getByRole('button', { name: 'Link to saved run', exact: true });
  await expect(link).toBeDisabled();
  await page.getByText('Run 2', { exact: false }).click();
  await link.click();
  await page.waitForURL(`**/shows/${ids[1]}`);
  const rows = await savedPerformances(fan, title);
  expect(rows.map((row) => [row.id, row.date]).sort()).toEqual([[ids[0], null], [ids[1], day]].sort());
  await context.close();
});
