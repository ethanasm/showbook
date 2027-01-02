import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
// By path: loaded as `@showbook/shared` from a module, its names don't resolve.
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { addDays, instantInZone } from '../../../packages/shared/src/utils/venue-time';
import { storedPlans, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { faultLog, setClock, setFault } from './stack.mjs';

/** 03A to 03C: what someone saves for the night is there on the night. */

const user = PERSONAS.pro_user;
const LA = 'America/Los_Angeles';
/** Server and browser both move, so days and "today" agree. */
const night = addDays(todayInTimeZone(LA), 3);

test.afterEach(async () => {
  await setFault('none', '');
  await setClock(0);
});

async function signIn(browser: Browser, baseURL: string, { persona = user, at }: { persona?: typeof user; at?: Date } = {}): Promise<Page> {
  const context = await browser.newContext({ baseURL });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(persona), url: baseURL, httpOnly: true, sameSite: 'Lax' },
  ]);
  const page = await context.newPage();
  if (at) await page.clock.install({ time: at });
  return page;
}

async function ticketFor(page: Page): Promise<string> {
  const id = randomUUID();
  const answer = await page.request.post('/api/trpc/shows.create', {
    data: {
      json: {
        id,
        kind: 'comedy',
        headliner: { name: `Night ${id.slice(0, 8)}` },
        venue: { name: `Night Room ${id.slice(0, 8)}`, city: 'Los Angeles', country: 'US', lat: 34.05, lng: -118.24 },
        date: night,
        hasTickets: true,
        seat: 'Row C Seat 4',
      },
    },
  });
  expect(answer.status(), await answer.text()).toBe(200);
  return id;
}

const openPlan = async (page: Page) => {
  await page.getByTestId('show-actions-more').click();
  await page.getByTestId('action-plan').click();
  return page.getByTestId('plan-form');
};

test('doors and entry survive a refused save, a lost reply and a new sign-in', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  const id = await ticketFor(page);
  await page.goto(`/shows/${id}`);
  await expect(page.getByTestId('show-hero')).toHaveAttribute('data-look', 'daily');

  const form = await openPlan(page);
  await form.getByLabel('Doors').fill('19:00');
  await form.getByLabel('Start').fill('20:00');
  await form.getByLabel('Ends').fill('22:30');
  await form.getByLabel('Entrance').fill('North gate');
  await form.getByLabel('Entry notes').fill('Clear bags only');

  // Refused: nothing stored, everything still typed.
  await setFault('reject', 'shows.setPlan');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toContainText('still here');
  expect(await storedPlans(id)).toHaveLength(0);
  await expect(form.getByLabel('Entrance')).toHaveValue('North gate');

  // Stored, but the answer got lost: trying again leaves one plan.
  await setFault('drop-ack', 'shows.setPlan');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('button', { name: 'Save' })).toBeEnabled();
  await expect(form.getByRole('alert')).toBeVisible();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  expect((await storedPlans(id)).map((row) => ({ ...row }))).toEqual([
    { doors: '19:00:00', ends: '22:30:00', entrance: 'North gate', entry_notes: 'Clear bags only', for_date: night },
  ]);

  // On the night, in another browser: the show-day page, by the venue's clock.
  const at = instantInZone(night, '17:00', LA);
  await setClock(`${at.getTime() - Date.now()}ms`);
  const later = await signIn(browser, baseURL!, { at });
  await later.goto(`/shows/${id}`);
  const hero = later.getByTestId('show-hero');
  await expect(hero).toContainText('Tonight');
  await expect(hero).toContainText('Row C Seat 4');
  await expect(hero).toContainText('Doors 7 PM');
  await expect(later.getByTestId('show-stub')).toContainText(/2h|1h 59m/);
  const evening = later.getByTestId('evening-card');
  await expect(evening).toContainText('North gate');
  await expect(evening).toContainText('10:30 PM');
  await expect(evening).toContainText('Clear bags only');

  // The website is opened before going in and the connection drops.
  await later.context().setOffline(true);
  await expect(later.getByTestId('offline-strip')).toContainText('Plan saved at');
  await expect(hero).toContainText('Bring your official ticket');
  await expect(evening).toContainText('North gate');

  // Meanwhile another browser changes the way in. Back within seconds, or after
  // a first try that failed, the page catches up without a reload.
  const change = async (doors: string, entrance: string) => {
    // `was` empty: everything was edited.
    const plan = { showId: id, start: '20:00', doors, ends: '22:30', entrance, entryNotes: 'Bring photo ID', was: {} };
    expect((await page.request.post('/api/trpc/shows.setPlan', { data: { json: plan } })).status()).toBe(200);
  };
  await change('18:30', 'South gate');
  await later.context().setOffline(false);
  await expect(evening).toContainText('South gate');
  await expect(evening).toContainText('Bring photo ID');
  await expect(hero).toContainText('Doors 6:30 PM');
  await expect(later.getByTestId('show-stub')).toContainText(/1h (30|29)m/);
  await expect(later.getByTestId('offline-strip')).toHaveCount(0);

  await later.context().setOffline(true);
  await expect(later.getByTestId('offline-strip')).toContainText('Offline');
  await change('18:45', 'East gate');
  await later.route('**/api/trpc/**shows.detail**', (route) => route.abort());
  await later.context().setOffline(false);
  await expect(later.getByTestId('offline-strip')).toContainText('Checking for changes');
  await later.unroute('**/api/trpc/**shows.detail**');
  await expect(evening).toContainText('East gate', { timeout: 30_000 });
  await expect(hero).toContainText('Doors 6:45 PM');
  await expect(later.getByTestId('offline-strip')).toHaveCount(0);

  // Afterwards it is an archive ticket, not a show still to come.
  const after = instantInZone(addDays(night, 1), '09:00', LA);
  await setClock(`${after.getTime() - Date.now()}ms`);
  const morning = await signIn(browser, baseURL!, { at: after });
  await morning.goto(`/shows/${id}`);
  await expect(morning.getByTestId('show-hero')).toHaveAttribute('data-look', 'archive');
});

test('a note leaves a gate and doors changed elsewhere alone', async ({ browser, baseURL }) => {
  const at = instantInZone(night, '17:00', LA);
  const desk = await signIn(browser, baseURL!);
  const was = { start: '20:00', doors: '19:00', ends: '22:30', entrance: 'North gate', entryNotes: 'Clear bags only' };
  const save = async (id: string, plan: object) =>
    expect((await desk.request.post('/api/trpc/shows.setPlan', { data: { json: { showId: id, ...was, ...plan, was: {} } } })).status()).toBe(200);
  const merged = { doors: '18:30:00', ends: '22:30:00', entrance: 'South gate', entry_notes: 'Bring photo ID', for_date: night };

  // The form is opened while the page is still catching up. It is saved before
  // it has caught up, or after, when the card behind already says South gate.
  for (const order of ['before', 'after']) {
    await setClock(0);
    const id = await ticketFor(desk);
    await save(id, {});
    await setClock(`${at.getTime() - Date.now()}ms`);
    const phone = await signIn(browser, baseURL!, { at });
    await phone.goto(`/shows/${id}`);
    const evening = phone.getByTestId('evening-card');
    await expect(evening).toContainText('North gate');

    await phone.context().setOffline(true);
    await expect(phone.getByTestId('offline-strip')).toBeVisible();
    await save(id, { doors: '18:30', entrance: 'South gate' });
    await phone.route('**/api/trpc/**shows.detail**', (route) => route.abort());
    await phone.context().setOffline(false);
    await expect(phone.getByTestId('offline-strip')).toContainText('Checking for changes');
    const form = await openPlan(phone);
    await form.getByLabel('Entry notes').fill('Bring photo ID');
    if (order === 'after') {
      await phone.unroute('**/api/trpc/**shows.detail**');
      await expect(evening).toContainText('South gate', { timeout: 30_000 });
      await expect(form.getByLabel('Entrance')).toHaveValue('North gate');
    }
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);
    await phone.unroute('**/api/trpc/**shows.detail**');

    // A late save from an app that doesn't say what was edited is refused.
    const old = await desk.request.post('/api/trpc/shows.setPlan', { data: { json: { showId: id, forDate: night, ...was, entryNotes: 'Late' } } });
    expect(old.status(), await old.text()).toBe(409);
    expect((await storedPlans(id)).map((row) => ({ ...row }))).toEqual([merged]);
    for (const page of [phone, await signIn(browser, baseURL!, { at })]) {
      await page.goto(`/shows/${id}`);
      await expect(page.getByTestId('evening-card')).toContainText('South gate');
      await expect(page.getByTestId('evening-card')).toContainText('Bring photo ID');
      await expect(page.getByTestId('show-hero')).toContainText('Doors 6:30 PM');
    }
  }
});

test('the same field changed in two places is asked about, never overwritten', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  const id = await ticketFor(page);
  const save = (gate: string) =>
    page.request.post('/api/trpc/shows.setPlan', { data: { json: { showId: id, doors: '19:00', ends: null, entrance: gate, entryNotes: 'Clear bags only', was: {} } } });
  expect((await save('North gate')).status()).toBe(200);
  await page.goto(`/shows/${id}`);

  const form = await openPlan(page);
  const entrance = form.getByRole('textbox', { name: 'Entrance' });
  expect((await save('South gate')).status()).toBe(200);
  await entrance.fill('East gate');
  await form.getByLabel('Entry notes').fill('');
  await form.getByRole('button', { name: 'Save' }).click();
  const newer = form.getByTestId('newer-entrance');
  await expect(newer).toContainText('Entrance changed elsewhere to South gate.');
  await expect(entrance).toHaveValue('East gate');
  expect((await storedPlans(id))[0]).toMatchObject({ entrance: 'South gate', entry_notes: 'Clear bags only' });
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/web-plan-changed-elsewhere.png` });

  await newer.getByRole('button').click();
  await expect(entrance).toHaveValue('South gate');
  await expect(newer).toHaveCount(0);
  // Typed again, and saved: kept, and the cleared note with it.
  await entrance.fill('East gate');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  expect((await storedPlans(id))[0]).toMatchObject({ doors: '19:00:00', entrance: 'East gate', entry_notes: null });
});

test('a plan is the owner’s alone, and goes with the show', async ({ browser, baseURL }) => {
  const page = await signIn(browser, baseURL!);
  const id = await ticketFor(page);
  const plan = { showId: id, doors: '18:30', ends: null, entrance: 'Side door', entryNotes: null };
  const save = (from: Page) => from.request.post('/api/trpc/shows.setPlan', { data: { json: plan } });

  const other = await signIn(browser, baseURL!, { persona: PERSONAS.other_user });
  expect((await save(other)).status()).toBe(404);
  expect(await storedPlans(id)).toHaveLength(0);
  expect((await save(page)).status()).toBe(200);
  expect(await storedPlans(id)).toHaveLength(1);

  const gone = await page.request.post('/api/trpc/shows.delete', { data: { json: { showId: id } } });
  expect(gone.status(), await gone.text()).toBe(200);
  expect((await storedShows(user)).some((show) => show.id === id)).toBe(false);
  expect(await storedPlans(id)).toHaveLength(0);
});

test('delayed ticket count and entry note keep newer times and entrance on retry', async ({ browser, baseURL }) => {
  const desk = await signIn(browser, baseURL!);
  const phone = await signIn(browser, baseURL!);
  const showId = await ticketFor(desk);
  const was = { start: '20:00', doors: '19:00', ends: '22:30', entrance: 'North gate', entryNotes: 'Clear bags only' };
  const changePlan = async (fields: object) => {
    const response = await desk.request.post('/api/trpc/shows.setPlan', { data: { json: { showId, forDate: night, ...fields, was: {} } } });
    expect(response.status(), await response.text()).toBe(200);
  };
  await changePlan(was);

  // Both saves wait on the phone while another device updates this same ticket.
  const count = { showId, newState: 'ticketed', ticketCount: 3 };
  const note = { showId, forDate: night, ...was, entryNotes: 'Bring photo ID', was };
  const newer = { ...was, start: '20:30', doors: '18:30', entrance: 'South gate' };
  await changePlan(newer);

  const check = async (plan: typeof newer, entryNotes: string) => {
    expect((await storedShows(user)).filter((row) => row.id === showId)).toMatchObject([
      { state: 'ticketed', ticket_count: 3, date: night, seat: 'Row C Seat 4' },
    ]);
    expect(await storedPlans(showId)).toMatchObject([{
      for_date: night, doors: plan.doors + ':00', ends: '22:30:00', entrance: plan.entrance, entry_notes: entryNotes,
    }]);
    const read = await phone.request.get('/api/trpc/shows.detail', { params: { input: JSON.stringify({ json: { showId } }) } });
    expect(read.status()).toBe(200);
    expect((await read.json()).result.data.json.clock.start).toBe(plan.start);
  };
  const send = (procedure: string, json: object) => phone.request.post('/api/trpc/' + procedure, { data: { json } });
  const loseReply = async (procedure: string, payload: object) => {
    await setFault('drop-ack', procedure);
    await expect(send(procedure, payload)).rejects.toThrow();
    expect((await faultLog()).at(-1)).toMatchObject({ procedure, mode: 'drop-ack', upstreamStatus: 200 });
  };

  await loseReply('shows.updateState', count);
  await check(newer, was.entryNotes);
  expect((await send('shows.updateState', count)).status()).toBe(200);
  await check(newer, was.entryNotes);
  await loseReply('shows.setPlan', note);
  await check(newer, note.entryNotes);

  // Another change lands between the successful note write and its retry.
  const latest = { ...newer, start: '21:00', doors: '18:45', entrance: 'East gate', entryNotes: note.entryNotes };
  await changePlan(latest);
  await check(latest, note.entryNotes);
  expect((await send('shows.setPlan', note)).status()).toBe(200);
  await check(latest, note.entryNotes);
});
