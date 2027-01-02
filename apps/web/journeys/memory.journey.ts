import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { storedPhotos, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { setFault } from './stack.mjs';

/** 04D: what is added after a show is kept, and a missed one isn't counted. */

const user = PERSONAS.pro_user;

test.afterEach(() => setFault('none', ''));

async function signIn(browser: Browser, baseURL: string): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(user), url: baseURL, httpOnly: true, sameSite: 'Lax' },
  ]);
  return context.newPage();
}

async function pastShow(page: Page): Promise<string> {
  const id = randomUUID();
  const answer = await page.request.post('/api/trpc/shows.create', {
    data: {
      json: {
        id,
        kind: 'comedy',
        headliner: { name: `Memory ${id.slice(0, 8)}` },
        venue: { name: `Memory Room ${id.slice(0, 8)}`, city: 'Los Angeles', country: 'US', lat: 34.05, lng: -118.24 },
        date: '2024-03-08',
        notes: 'Meet Maya by the fountain.',
      },
    },
  });
  expect(answer.status(), await answer.text()).toBe(200);
  return id;
}

const stored = async (id: string) => (await storedShows(user)).find((show) => show.id === id);

test('a memory survives a refusal and a lost reply, and is added once', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  const id = await pastShow(page);
  await page.goto(`/shows/${id}`);
  await page.getByTestId('add-memory').click();
  await expect(page.getByTestId('memory-original')).toContainText('Meet Maya by the fountain.');

  await page.getByTestId('memory-save').click();
  await expect(page.getByTestId('memory-form').getByRole('alert')).toHaveText('Add a photo or a note.');

  const text = page.getByTestId('memory-text');
  await text.fill('She knew every word.');
  await setFault('reject', 'shows.addMemory');
  await page.getByTestId('memory-save').click();
  await expect(page.getByTestId('memory-form').getByRole('alert')).toContainText('still here');
  await expect(text).toHaveValue('She knew every word.');
  expect((await stored(id))?.notes).toBe('Meet Maya by the fountain.');

  // Kept by the server, but the answer got lost, and the show can't be read either.
  const added = 'Meet Maya by the fountain.\n\nShe knew every word.';
  await page.route('**/api/trpc/*shows.detail*', (route) => route.abort());
  await setFault('drop-ack', 'shows.addMemory');
  await page.getByTestId('memory-save').click();
  await expect(page.getByTestId('memory-form').getByRole('alert')).toContainText('still here');
  expect((await stored(id))?.notes).toBe(added);
  await page.unroute('**/api/trpc/*shows.detail*');
  // Something else goes below it before the second try.
  const other = await page.request.post('/api/trpc/shows.addMemory', { data: { json: { showId: id, id: randomUUID(), text: 'Rained after.' } } });
  expect(other.status()).toBe(200);
  await page.getByTestId('memory-save').click();
  await page.waitForURL(`**/shows/${id}`);
  expect((await stored(id))?.notes).toBe(`${added}\n\nRained after.`);

  const later = await signIn(browser, baseURL!);
  await later.goto(`/shows/${id}`);
  await expect(later.getByTestId('after-card')).toContainText('She knew every word.');

  // With the show readable, a lost reply is settled without a second try.
  await later.getByTestId('add-memory').click();
  await later.getByTestId('memory-text').fill('Home by one.');
  await setFault('drop-ack', 'shows.addMemory');
  await later.getByTestId('memory-save').click();
  await later.waitForURL(`**/shows/${id}`);
  expect((await stored(id))?.notes).toBe(`${added}\n\nRained after.\n\nHome by one.`);
});

test('words changed after a lost reply do not quietly leave both versions', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  const id = await pastShow(page);
  await page.goto(`/shows/${id}/memory`);
  await page.getByTestId('memory-text').fill('She new every word.');
  await page.route('**/api/trpc/*shows.detail*', (route) => route.abort());
  await setFault('drop-ack', 'shows.addMemory');
  await page.getByTestId('memory-save').click();
  const alert = page.getByTestId('memory-form').getByRole('alert');
  await expect(alert).toContainText('still here');

  // Still no connection on the second try, which must not forget the first.
  await page.getByTestId('memory-text').fill('She knew every word.');
  const asked = page.waitForEvent('requestfailed', (r) => r.url().includes('shows.detail'));
  await page.getByTestId('memory-save').click();
  await asked;
  await expect(alert).toContainText('still here');
  expect((await stored(id))?.notes).toBe('Meet Maya by the fountain.\n\nShe new every word.');

  await page.unroute('**/api/trpc/*shows.detail*');
  await page.getByTestId('memory-save').click();
  await expect(alert).toContainText('saved after all');
  await expect(page.getByTestId('memory-original')).toContainText('She new every word.');
  await expect(page.getByTestId('memory-text')).toHaveValue('She knew every word.');
  expect((await stored(id))?.notes).toBe('Meet Maya by the fountain.\n\nShe new every word.');
});

test('a photo that did not upload stays in the form, and the note is not added again', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  const id = await pastShow(page);
  await page.goto(`/shows/${id}/memory`);
  const photo = await page.screenshot();
  await page.getByTestId('memory-photo-input').setInputFiles({ name: 'encore.png', mimeType: 'image/png', buffer: photo });
  await page.getByTestId('memory-text').fill('The encore.');

  await setFault('reject', 'media.createUploadIntent');
  await page.getByTestId('memory-save').click();
  await expect(page.getByTestId('memory-form').getByRole('alert')).toContainText('Your note is saved.');
  await expect(page.getByRole('button', { name: 'Remove photo 1' })).toBeVisible();
  await expect(page.getByTestId('memory-save')).toHaveText('Retry photo');
  await expect(page.getByTestId('memory-text')).toHaveValue('');
  expect(await storedPhotos(id)).toHaveLength(0);

  await page.getByTestId('memory-save').click();
  await page.waitForURL(`**/shows/${id}`);
  expect((await storedPhotos(id)).map((row) => row.status)).toEqual(['ready']);
  expect((await stored(id))?.notes).toBe('Meet Maya by the fountain.\n\nThe encore.');

  const later = await signIn(browser, baseURL!);
  await later.goto(`/shows/${id}`);
  const picture = later.getByTestId('after-card').locator('img');
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});

test('a show its seller wrongly called off can be changed back once it is over', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  const id = await pastShow(page);
  // What the nightly job leaves after a night the listing says is cancelled.
  expect((await page.request.post('/api/trpc/shows.setTicketStatus', { data: { json: { showId: id, status: 'cancelled' } } })).ok()).toBe(true);
  await page.goto(`/shows/${id}`);
  await expect(page.getByTestId('show-status')).toHaveText('Cancelled');
  await expect(page.getByTestId('attendance-change')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show options' }).click();
  await expect(page.getByTestId('action-mark-sold-out')).toHaveCount(0);
  await expect(page.getByTestId('action-mark-cancelled')).toHaveText('Clear cancelled');
  await page.getByTestId('action-mark-cancelled').click();
  await expect(page.getByTestId('show-status')).toHaveText('Attended');
  await expect(page.getByTestId('attendance-change')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('show-status')).toHaveText('Attended');
  await page.getByRole('button', { name: 'Show options' }).click();
  await expect(page.getByTestId('action-mark-cancelled')).toHaveCount(0);
});

test('the keyboard keeps its place while attendance and a memory are saved', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  const id = await pastShow(page);
  await page.goto(`/shows/${id}`);
  let sent = 0;
  let answer = () => {};
  const hold = async (procedure: string) => {
    sent = 0;
    await page.route(`**/api/trpc/${procedure}*`, async (route) => {
      sent += 1;
      await new Promise<void>((resolve) => (answer = resolve));
      await route.continue();
    });
  };

  await hold('shows.setAttendance');
  await setFault('reject', 'shows.setAttendance');
  await page.getByTestId('attendance-change').focus();
  await page.keyboard.press('Enter');
  const missed = page.getByTestId('attendance-missed');
  await missed.focus();
  await page.keyboard.press('Enter');
  await expect(missed).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await expect(missed).toBeFocused();
  await expect.poll(() => sent).toBe(1);
  answer();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  expect(sent).toBe(1);
  await expect(missed).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('attendance-change')).toBeFocused();

  await hold('shows.addMemory');
  await setFault('reject', 'shows.addMemory');
  await page.getByTestId('add-memory').click();
  await page.getByTestId('memory-text').fill('The whole room sang.');
  const save = page.getByTestId('memory-save');
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await expect.poll(() => sent).toBe(1);
  answer();
  await expect(page.getByTestId('memory-form').getByRole('alert')).toBeVisible();
  expect(sent).toBe(1);
  await expect(save).toBeFocused();
  await page.unrouteAll();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('memory-form')).toHaveCount(0);
  expect((await stored(id))?.notes).toContain('The whole room sang.');
});

test('attendance that saved without an answer is shown as saved', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  const id = await pastShow(page);
  await page.goto(`/shows/${id}`);
  const change = page.getByTestId('attendance-change');
  let sent = 0;
  page.on('request', (r) => (sent += r.url().includes('shows.setAttendance') ? 1 : 0));

  await change.click();
  await setFault('drop-ack', 'shows.setAttendance');
  await page.getByTestId('attendance-sold').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('show-status')).toHaveText('Sold');
  await expect(page.getByTestId('after-card')).toContainText('Sold');
  await expect(page.getByTestId('add-memory')).toHaveCount(0);
  expect(sent).toBe(1);
  expect((await stored(id))?.attendance).toBe('sold');

  // When the show can't be read either, it says so, and the same choice can be sent again.
  await page.route('**/api/trpc/*shows.detail*', (route) => route.abort());
  await change.click();
  await setFault('drop-ack', 'shows.setAttendance');
  await page.getByTestId('attendance-attended').click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText("couldn't check", { timeout: 15_000 });
  expect((await stored(id))?.attendance).toBeNull();
  await page.unroute('**/api/trpc/*shows.detail*');
  await page.getByTestId('attendance-attended').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('show-status')).toHaveText('Attended');
  await expect(page.getByTestId('add-memory')).toBeVisible();
});

test('a missed show is kept, says so everywhere, and can be changed back', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  const id = await pastShow(page);
  await page.goto(`/shows/${id}`);
  await page.getByTestId('attendance-change').click();

  const missed = page.getByTestId('attendance-missed');
  let sent = 0;
  page.on('request', (r) => (sent += r.url().includes('shows.setAttendance') ? 1 : 0));
  await setFault('reject', 'shows.setAttendance');
  await missed.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  expect((await stored(id))?.attendance).toBeNull();
  expect(sent).toBe(1);

  // Retry from the keyboard without moving focus back to the rejected choice.
  await expect(missed).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(sent).toBe(2);
  await expect(page.getByTestId('show-status')).toHaveText('Missed');
  await expect(page.getByTestId('add-memory')).toHaveCount(0);
  expect(await stored(id)).toMatchObject({ state: 'past', attendance: 'missed', notes: 'Meet Maya by the fountain.' });

  const later = await signIn(browser, baseURL!);
  await later.goto(`/shows/${id}`);
  await expect(later.getByTestId('after-card')).toContainText('Missed');
  await later.getByTestId('attendance-change').click();
  await expect(later.getByTestId('attendance-missed')).toHaveAttribute('aria-pressed', 'true');
  await later.getByTestId('attendance-attended').click();
  await expect(later.getByTestId('show-status')).toHaveText('Attended');
  expect((await stored(id))?.attendance).toBeNull();
});
