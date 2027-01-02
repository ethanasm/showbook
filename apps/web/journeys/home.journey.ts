import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
// By path: loaded as `@showbook/shared` from a module, its names don't resolve.
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { addDays } from '../../../packages/shared/src/utils/venue-time';
import { assertSavedOnce } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { setFault } from './stack.mjs';

/** Home, from nothing saved to a next show, a list and a memory. Nobody else uses this account. */

const user = PERSONAS.home_user;
const today = todayInTimeZone('America/Los_Angeles');

test.afterEach(() => setFault('none', ''));

async function signIn(browser: Browser, baseURL: string): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(user), url: baseURL, httpOnly: true, sameSite: 'Lax' },
  ]);
  return context.newPage();
}

async function addShow(page: Page, headliner: string, days: number) {
  await page.locator('.add-kind', { hasText: 'Comedy' }).first().click();
  await page.getByRole('textbox', { name: 'Artist or show', exact: true }).fill(headliner);
  await page.locator('#add-date').fill(addDays(today, days));
  await page.locator('#add-venue').fill(`${headliner} Room`);
  await page.getByTestId('add-venue-use-typed').click();
  await page.locator('#add-venue-city').fill('Oakland');
  await page.getByTestId('add-continue').click();
}

test('a first visit becomes a logbook, for the next browser too', async ({ browser, baseURL }) => {
  const tag = randomUUID().slice(0, 8);
  const [next, later, past] = [`Next ${tag}`, `Later ${tag}`, `Past ${tag}`];
  const page = await signIn(browser, baseURL!);
  const save = page.getByTestId('add-save');
  const onShowPage = () => page.waitForURL(/\/shows\/[0-9a-f-]{36}/, { timeout: 20_000 });

  await page.goto('/home');
  // In main, because React holds a hidden copy of the page beside it while it streams in.
  const welcome = page.getByRole('main').getByTestId('home-empty-state');
  await welcome.getByRole('link', { name: 'Add a show' }).click();
  await addShow(page, next, 5);

  // A save that fails leaves Home as it was, and the form where it was.
  await setFault('reject', 'shows.create');
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: /save/i }).first()).toBeVisible();
  const other = await signIn(browser, baseURL!);
  await other.goto('/home');
  await expect(other.getByRole('main').getByTestId('home-empty-state')).toBeVisible();
  await save.click();
  await onShowPage();

  for (const [name, days] of [[later, 9], [past, -3]] as const) {
    await page.goto('/add');
    await page.waitForLoadState('networkidle');
    await addShow(page, name, days);
    await save.click();
    await onShowPage();
  }
  const stored = await assertSavedOnce(user, { headliner: next });

  // Home as another browser sees it.
  await other.reload();
  const hero = other.getByRole('main').getByTestId('hero-card');
  await expect(hero).toHaveAttribute('data-show-id', stored.id);
  await expect(hero.getByRole('heading', { name: next })).toBeVisible();
  const comingUp = other.getByRole('region', { name: 'Coming up' });
  await expect(comingUp).toContainText(later);
  await expect(comingUp, 'the next show is said once').not.toContainText(next);
  await expect(other.getByRole('region', { name: 'Recently' })).toContainText(past);

  await comingUp.getByRole('link', { name: later }).first().click();
  await expect(other.getByRole('heading', { name: later }).first()).toBeVisible();
});
