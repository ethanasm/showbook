import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { outsideCalls, runJob } from './stack.mjs';

/**
 * 00D on the built app: a free account's logbook works and costs nothing, by
 * hand or overnight. The Pro account at the end does the same things and does
 * cause calls, so the zero before it means something.
 */

type Persona = (typeof PERSONAS)[keyof typeof PERSONAS];

/** Everything a saved show or a followed artist can set off overnight. */
const NIGHT = [
  'enrichment/setlist-retry',
  'enrichment/setlist-corpus-fill-refresh',
  'enrichment/setlist-tour-watch',
  'backfill/performer-mbids',
  'backfill/performer-images',
  'backfill/performer-ids',
  'backfill/venue-photos',
  'backfill/show-cover-images',
  'backfill/show-ticket-urls',
  'notifications/daily-digest',
];

/** Costs money, or uses up a key everybody shares. Nominatim does neither. */
const PAID = ['places.googleapis.com', 'api.groq.com', 'app.ticketmaster.com', 'api.setlist.fm', 'api.resend.com'];
const paidCalls = (from: number) =>
  outsideCalls().slice(from).filter((call: { host: string }) => PAID.includes(call.host));

const headers = async (persona: Persona) => ({
  authorization: `Bearer ${await mintSession(persona)}`,
  cookie: `${SESSION_COOKIE}=`,
});
async function call(request: APIRequestContext, persona: Persona, procedure: string, input?: object) {
  const answer = input
    ? await request.post(`/api/trpc/${procedure}`, { headers: await headers(persona), data: { json: input } })
    : await request.get(`/api/trpc/${procedure}`, { headers: await headers(persona) });
  const body = await answer.json();
  return { status: answer.status(), data: body.result?.data?.json, error: body.error?.json?.data };
}

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** One of each kind, upcoming and past, the way the app saves them. */
async function fillLogbook(request: APIRequestContext, persona: Persona) {
  const ids: string[] = [];
  for (const [kind, name, date] of [
    ['concert', 'Band', inDays(40)],
    ['concert', 'Old Band', '2024-03-02'],
    ['theatre', 'Play', inDays(50)],
    ['comedy', 'Comic', inDays(60)],
  ] as const) {
    const tag = randomUUID().slice(0, 6);
    const id = randomUUID();
    const made = await call(request, persona, 'shows.create', {
      id, kind, date, hasTickets: false, clientToday: inDays(0),
      headliner: { name: `${name} ${tag}` },
      venue: { name: `Room ${tag}`, city: 'Oakland', country: 'US' },
    });
    expect(made.status, JSON.stringify(made)).toBe(200);
    ids.push(id);
  }
  return ids;
}

async function night() {
  const done = await Promise.all(NIGHT.map(async (job) => [job, (await runJob(job)).state]));
  expect(Object.fromEntries(done)).toEqual(Object.fromEntries(NIGHT.map((job) => [job, 'completed'])));
}

test.describe.configure({ mode: 'serial', timeout: 90_000 });

test('00D each account has the access it paid for', async ({ request }) => {
  const tiers = {
    free_user: 'free', pass_user: 'free', pro_user: 'pro', legacy_user: 'pro',
    lifetime_user: 'pro', expired_user: 'free', refunded_user: 'free',
  } as const;
  for (const [key, tier] of Object.entries(tiers)) {
    const { data } = await call(request, PERSONAS[key as keyof typeof tiers], 'pass.status');
    expect(data?.tier, key).toBe(tier);
  }
});

test('00D a free logbook works and causes no paid call, by day or overnight', async ({ request }) => {
  const before = outsideCalls().length;
  const ids = await fillLogbook(request, PERSONAS.free_user);
  expect((await storedShows(PERSONAS.free_user)).map((s) => s.id).sort()).toEqual([...ids].sort());
  for (const id of ids) {
    await call(request, PERSONAS.free_user, `setlistIntel.predictedSetlist?input=${encodeURIComponent(JSON.stringify({ json: { showId: id } }))}`);
    await request.get(`/api/show-cover/${id}`, { headers: await headers(PERSONAS.free_user) });
  }
  const chat = await call(request, PERSONAS.free_user, 'enrichment.parseChat', { freeText: 'Saw a band in Oakland' });
  expect(chat.status).not.toBe(200);
  await night();
  expect(paidCalls(before)).toEqual([]);
});

test('00D a pass is for one show, claimed once', async ({ request }) => {
  const [show, , other] = await fillLogbook(request, PERSONAS.pass_user);
  const claims = await Promise.all([1, 2, 3].map(() => call(request, PERSONAS.pass_user, 'pass.claim', { showId: show })));
  expect(claims.map((c) => c.status)).toEqual([200, 200, 200]);
  expect((await call(request, PERSONAS.pass_user, 'pass.claim', { showId: other })).status).toBe(409);
  expect((await call(request, PERSONAS.free_user, 'pass.claim', { showId: show })).status).toBe(404);
  const { data } = await call(request, PERSONAS.pass_user, 'pass.status');
  expect(data).toMatchObject({ tier: 'pass', pass: { id: show }, passAvailable: false });
});

const signIn = async (page: Page, persona: Persona, baseURL: string | undefined) =>
  page.context().addCookies([{ name: SESSION_COOKIE, value: await mintSession(persona), url: baseURL! }]);

test('00D the Pro screen leads to the free pass, which goes on the show that was opened', async ({ page, request, baseURL }) => {
  const persona = PERSONAS.expired_user;
  const [show, , other] = await fillLogbook(request, persona);
  await signIn(page, persona, baseURL);
  // Where the whole-app paywall is: nobody is held there with plans.
  await page.goto('/subscribe');
  await expect(page).toHaveURL(/\/preferences\/subscription$/);
  await expect(page.getByTestId('pro-paywall')).toBeVisible();
  // The offer has one header, its own.
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeHidden();
  await page.getByRole('link', { name: 'Preview my free pass' }).click();
  await page.getByTestId('pass-picker').getByRole('link', { name: /Time pending · .*Band/ }).click();
  await expect(page.getByTestId('pass-preview')).toContainText('end of day');
  expect((await call(request, persona, 'pass.status')).data.pass).toBeNull();
  await page.getByRole('button', { name: 'Activate for this show' }).click();
  await expect(page.getByTestId('pass-active')).toContainText('Active through');
  expect((await call(request, persona, 'pass.status')).data.pass.id).toBe(show);
  // It is still there after the page loads anew, and no other show can have it.
  await page.reload();
  await expect(page.getByTestId('pass-active')).toBeVisible();
  await page.goto(`/preferences/subscription/pass?show=${other}`);
  await expect(page.getByTestId('pass-taken')).toContainText('Your original choice stays covered');
});

/** A theatre ticket, all of them for the same title, day and room. */
async function saveTicket(request: APIRequestContext, persona: Persona, title: string, more: object) {
  const id = randomUUID();
  const saved = await call(request, persona, 'shows.create', {
    id, kind: 'theatre', date: inDays(40), clientToday: inDays(0), hasTickets: true,
    headliner: { name: title }, productionName: title,
    venue: { name: 'Playhouse', city: 'Berkeley', country: 'US' },
    ...more,
  });
  expect(saved.status, JSON.stringify(saved)).toBe(200);
  return saved.data.id as string;
}

test('04A two tickets with the same details keep the pass until a start tells them apart', async ({ page, request, baseURL }) => {
  const persona = PERSONAS.refunded_user;
  const title = 'Summer Sky and the Unusually Long Evening at the Playhouse';
  const evening = await saveTicket(request, persona, title, { seat: 'GA', notes: 'Evening with Alex' });
  const matinee = await saveTicket(request, persona, title, { seat: 'GA', notes: 'Matinee with Sam' });
  expect(matinee).not.toBe(evening);
  for (const showId of [matinee, evening]) {
    expect((await call(request, persona, 'pass.claim', { showId })).status).toBe(400);
  }
  await signIn(page, persona, baseURL);
  await page.goto('/preferences/subscription/pass');
  const picker = page.getByTestId('pass-picker');
  await expect(picker).toContainText('Your pass is safe');
  await expect(picker).not.toContainText('with Alex');
  // Whichever is first, the note says which one it is.
  await picker.getByRole('link', { name: /Check saved ticket 1/ }).click();
  const ticket = page.getByTestId('pass-check');
  const start = ticket.getByLabel(/Start on your ticket/);
  await expect(start).toBeVisible();
  if (!(await ticket.getByText('Evening with Alex').isVisible())) {
    await ticket.getByRole('link', { name: 'Check the other ticket' }).click();
  }
  await expect(ticket).toContainText('Evening with Alex');
  // Leaving changes nothing.
  await ticket.getByRole('button', { name: 'Cancel' }).click();
  await expect(picker).toContainText('Your pass is safe');
  await page.goto(`/preferences/subscription/pass?check=${evening}`);
  await start.fill('19:00');
  await ticket.getByRole('button', { name: 'Save time' }).click();
  await expect(picker).toBeVisible();
  await expect(picker).not.toContainText('Your pass is safe');
  expect((await call(request, persona, 'pass.status')).data).toMatchObject({ passAvailable: true, pass: null });

  await picker.getByRole('link', { name: /^7 PM/ }).click();
  await expect(page.getByTestId('pass-preview')).toContainText('7 PM');
  await expect(page.getByTestId('pass-preview')).toContainText('Evening with Alex');
  await page.getByRole('button', { name: 'Activate for this show' }).click();
  await expect(page.getByTestId('pass-active')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('pass-active')).toContainText('7 PM');
  expect((await call(request, persona, 'pass.status')).data.pass.id).toBe(evening);
  expect((await call(request, persona, 'pass.claim', { showId: matinee })).status).toBe(409);
  const kept = await storedShows(persona);
  expect(kept.find((s) => s.id === evening)?.notes).toBe('Evening with Alex');
});

test('04A another phone used the pass while this one was looking', async ({ page, request, baseURL }) => {
  const persona = PERSONAS.race_user;
  const matinee = await saveTicket(request, persona, 'Hadestown', { sourceRefs: { startTime: '13:00', wallet: { serialNumber: 'm' } } });
  const evening = await saveTicket(request, persona, 'Hadestown', { sourceRefs: { startTime: '19:00', wallet: { serialNumber: 'e' } } });
  await signIn(page, persona, baseURL);

  // One deleted there meanwhile is off the list, which says what happened.
  const gone = await saveTicket(request, persona, 'Gone Band', {});
  await page.goto(`/preferences/subscription/pass?show=${gone}`);
  await expect(page.getByTestId('pass-preview')).toContainText('Gone Band');
  expect((await call(request, persona, 'shows.delete', { showId: gone })).status).toBe(200);
  await page.getByRole('button', { name: 'Activate for this show' }).click();
  await expect(page.getByTestId('pass-picker').getByRole('alert')).toHaveText("That show isn't in your logbook any more.");

  await page.goto('/preferences/subscription/pass');
  await page.getByRole('link', { name: /^1 PM/ }).click();
  await expect(page.getByTestId('pass-preview')).toContainText('1 PM');
  expect((await call(request, persona, 'pass.claim', { showId: evening })).status).toBe(200);
  await page.getByRole('button', { name: 'Activate for this show' }).click();
  await expect(page.getByTestId('pass-taken')).toContainText('Activated on another device');
  await expect(page.getByTestId('pass-taken')).toContainText('7 PM');
  expect((await call(request, persona, 'pass.status')).data.pass.id).toBe(evening);
  await page.getByRole('link', { name: 'View covered show' }).click();
  await expect(page).toHaveURL(new RegExp(`/shows/${evening}`));
  expect(matinee).not.toBe(evening);
});

test('00D the same day and night for Pro does cause calls', async ({ request }) => {
  const before = outsideCalls().length;
  await fillLogbook(request, PERSONAS.pro_user);
  await night();
  const hosts = new Set(paidCalls(before).map((c: { host: string }) => c.host));
  expect([...hosts]).toEqual(expect.arrayContaining(['app.ticketmaster.com', 'api.setlist.fm', 'places.googleapis.com']));
});
