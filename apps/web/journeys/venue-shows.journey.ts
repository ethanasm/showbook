import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
// By path: loaded as `@showbook/shared` from a module, its names don't resolve.
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { groupByMonth } from '../../../packages/shared/src/utils/performance-label';
import { addDays } from '../../../packages/shared/src/utils/venue-time';
import { listProduction, savedPerformances, venueIdOf } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { runJob, setFault } from './stack.mjs';

/**
 * 01A: a production read from a venue's website, 17 performances on 15 days.
 * Saving the 7 PM keeps the 7 PM, not that day's 1 PM, in another browser too.
 */

const user = PERSONAS.pro_user;
const today = todayInTimeZone('America/Los_Angeles');
const firstNight = addDays(today, 49);
const twoShows = addDays(firstNight, 1);
const starts = [
  ...Array.from({ length: 15 }, (_, i) => `${addDays(firstNight, i * 2 - (i > 0 ? 1 : 0))} 19:00`),
  `${twoShows} 13:00`,
  `${addDays(twoShows, 2)} 13:00`,
];

async function signIn(browser: Browser, baseURL: string): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(user), url: baseURL, httpOnly: true, sameSite: 'Lax' },
  ]);
  return context.newPage();
}

// For a moment React also keeps a hidden copy of the streamed list.
const rowOf = (page: Page, title: string) => page.locator('.discover-row:visible', { hasText: title });
const watchButton = (page: Page, title: string) =>
  rowOf(page, title).getByRole('button', { name: /watch/i });

test.afterEach(() => setFault('none', ''));

test('01A the evening show chosen from a run is the one that is kept', async ({ browser, baseURL, request }) => {
  const title = `Come From Away ${randomUUID().slice(0, 6)}`;
  await listProduction(title, starts);
  // The website can't be reached from here, and what was read before still shows.
  expect((await runJob('venues/read-listings')).state).toBe('completed');
  const followed = await request.post('/api/trpc/venues.follow', {
    headers: { authorization: `Bearer ${await mintSession(user)}`, cookie: `${SESSION_COOKIE}=` },
    data: { json: { venueId: await venueIdOf('Berkeley Playhouse') } },
  });
  expect(followed.status(), await followed.text()).toBe(200);

  const page = await signIn(browser, baseURL!);
  await page.goto('/discover');
  const row = rowOf(page, title);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('17 performances');
  await expect(row).toContainText('Julia Morgan Theater');

  // Opening and closing the list saves nothing.
  const button = watchButton(page, title);
  await button.click();
  const chooser = page.getByRole('dialog', { name: title });
  const evening = chooser.getByTestId(`performance-${twoShows}-19:00`);
  await expect(evening).toBeVisible();
  await expect(chooser.getByTestId(/^performance-\d/)).toHaveCount(17);
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  expect(await savedPerformances(user, title)).toHaveLength(0);
  // The pointer hasn't moved: the row's menu comes up beside Watch, not over it.
  const menu = page.getByTestId('context-menu');
  await expect(menu).toBeVisible();
  const [menuBox, watchBox] = [(await menu.boundingBox())!, (await button.boundingBox())!];
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(watchBox.x);

  // A save that fails says so, and stays where it can be tried again.
  await button.click();
  await setFault('reject', 'discover.watchlist');
  await evening.click();
  await expect(chooser.getByRole('alert')).toContainText('didn’t save');
  const toasts = page.locator('[data-sonner-toast]');
  await expect(toasts, 'the list says it, once').toHaveCount(0);
  expect(await savedPerformances(user, title)).toHaveLength(0);
  await expect(evening, 'the keyboard is still on it').toBeFocused();

  await evening.click();
  await expect(chooser).toHaveCount(0);
  await expect(button).toContainText('Watching');
  const [saved, ...others] = await savedPerformances(user, title);
  expect(others).toHaveLength(0);
  expect(saved).toMatchObject({ state: 'watching', date: twoShows, day: twoShows, time: '19:00' });
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0);

  const fresh = await signIn(browser, baseURL!);
  await fresh.goto(`/shows/${saved!.id}`);
  await expect(fresh.getByTestId('show-hero')).toContainText('7 PM');
  await fresh.goto('/discover');
  await watchButton(fresh, title).click();
  await expect(fresh.getByRole('dialog').getByRole('button', { pressed: true })).toContainText(
    `${groupByMonth([{ localDate: twoShows }], today.slice(0, 4))[0]!.performances[0]!.day} 7 PM`,
  );

  // Reading the site again adds nothing and keeps the choice.
  expect((await runJob('venues/read-listings')).state).toBe('completed');
  expect(await savedPerformances(user, title)).toEqual([saved]);

  // Not sure after all: the show stays, and no date is made up.
  await fresh.getByTestId('performance-undecided').click();
  await expect(fresh.getByRole('dialog')).toHaveCount(0);
  expect(await savedPerformances(user, title)).toMatchObject([{ id: saved!.id, date: null, day: null }]);
});

test('01A turning a tablet keeps the list of nights open', async ({ browser, baseURL, request }) => {
  const title = `Come From Away ${randomUUID().slice(0, 6)}`;
  await listProduction(title, [`${twoShows} 13:00`, `${twoShows} 19:00`, `${addDays(twoShows, 1)} 19:00`]);
  expect((await runJob('venues/read-listings')).state).toBe('completed');
  await request.post('/api/trpc/venues.follow', {
    headers: { authorization: `Bearer ${await mintSession(user)}`, cookie: `${SESSION_COOKIE}=` },
    data: { json: { venueId: await venueIdOf('Berkeley Playhouse') } },
  });
  const [landscape, portrait] = [{ width: 1180, height: 820 }, { width: 820, height: 1180 }];
  const context = await browser.newContext({ baseURL, viewport: landscape, hasTouch: true, isMobile: true });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(user), url: baseURL!, httpOnly: true, sameSite: 'Lax' },
  ]);
  const page = await context.newPage();
  const chooser = page.getByRole('dialog', { name: title });
  const evening = chooser.getByTestId(`performance-${twoShows}-19:00`);
  const turn = async (size: typeof landscape) => {
    await page.setViewportSize(size);
    // Long enough for the page to have drawn itself again.
    await page.waitForTimeout(900);
    await expect(evening).toBeVisible();
  };

  for (const path of ['/discover', `/discover?day=${twoShows}`]) {
    await page.setViewportSize(landscape);
    await page.goto(path);
    await watchButton(page, title).tap();
    await expect(evening).toBeVisible();
    await turn(portrait);
    await turn(landscape);
    await page.keyboard.press('Escape');
    await expect(chooser).toHaveCount(0);
  }

  // A refused save is still there to try again after a turn.
  await watchButton(page, title).tap();
  await setFault('reject', 'discover.watchlist');
  await evening.tap();
  await expect(chooser.getByRole('alert')).toContainText('didn’t save');
  await turn(portrait);
  await expect(chooser.getByRole('alert')).toContainText('didn’t save');
  await evening.tap();
  await expect(chooser).toHaveCount(0);
  const fresh = await signIn(browser, baseURL!);
  await fresh.goto('/discover');
  await expect(watchButton(fresh, title)).toContainText('Watching');
  expect(await savedPerformances(user, title)).toMatchObject([{ state: 'watching', date: twoShows, time: '19:00' }]);
});

for (const action of ['Details', 'More actions', 'ArrowDown'] as const) {
  test(`01A ${action} returns focus to the same row across 900px`, async ({ browser, baseURL, request }) => {
    const title = `Come From Away ${randomUUID().slice(0, 6)}`;
    if (action === 'ArrowDown') {
      // Put this row below the fold even when this test runs alone.
      for (let day = 1; day <= 14; day++) {
        await listProduction(`Matinee ${day} ${randomUUID().slice(0, 6)}`, [`${addDays(firstNight, -day)} 13:00`]);
      }
    }
    await listProduction(title, [`${twoShows} 13:00`, `${twoShows} 19:00`]);
    expect((await runJob('venues/read-listings')).state).toBe('completed');
    await request.post('/api/trpc/venues.follow', {
      headers: { authorization: `Bearer ${await mintSession(user)}`, cookie: `${SESSION_COOKIE}=` },
      data: { json: { venueId: await venueIdOf('Berkeley Playhouse') } },
    });
    const details = action === 'Details';
    const context = await browser.newContext({ baseURL, hasTouch: action === 'More actions' });
    await context.addCookies([
      { name: SESSION_COOKIE, value: await mintSession(user), url: baseURL!, httpOnly: true, sameSite: 'Lax' },
    ]);
    const page = await context.newPage();
    await page.setViewportSize({ width: details ? 899 : 1180, height: 900 });
    await page.goto('/discover');
    if (details) await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
    const row = rowOf(page, title);
    const narrow = row.locator('.discover-row__open');
    const wide = row.locator('.discover-row__venue-link');
    const trigger = details ? narrow : action === 'ArrowDown' ? wide : page.getByRole('button', { name: `More actions for ${title}` });
    const panel = details ? page.getByTestId('discover-details') : page.getByRole('menu', { name: `Actions for ${title}` });
    if (action === 'ArrowDown') {
      // Start with a visible opener at the lower edge. Leave all scrolling after resize to the app.
      await trigger.evaluate((el) => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
      await expect(trigger).toBeInViewport({ ratio: 1 });
    }
    const open = async () => {
      await trigger.press(action === 'ArrowDown' ? 'ArrowDown' : 'Enter');
      await expect(panel).toBeVisible();
      const surface = action === 'ArrowDown' ? panel : page.getByRole('dialog');
      await expect(surface.locator(':focus')).toBeVisible();
    };
    await open();
    if (action !== 'More actions') {
      // Check ordinary Escape before replacing the opener at the breakpoint.
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      await open();
    }
    await page.setViewportSize({ width: details ? 900 : 820, height: 900 });
    await expect(details ? wide : narrow).toBeVisible();
    if (details) {
      await expect(panel).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await expect(panel).toBeHidden();
    const replacement = details ? wide : narrow;
    await expect(replacement).toBeFocused();
    await expect(replacement).toBeInViewport();
  });
}
