import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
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

test('00D the Pro screen uses the free pass for the show picked on it', async ({ page, request, baseURL }) => {
  const persona = PERSONAS.expired_user;
  const [show] = await fillLogbook(request, persona);
  await page.context().addCookies([
    { name: SESSION_COOKIE, value: await mintSession(persona), url: baseURL! },
  ]);
  // Where the whole-app paywall is: nobody is held there with plans.
  await page.goto('/subscribe');
  await expect(page).toHaveURL(/\/preferences\/subscription$/);
  await expect(page.getByTestId('pro-paywall')).toBeVisible();
  await page.getByRole('button', { name: 'Preview free pass' }).click();
  await page.getByLabel('Show', { exact: true }).selectOption(show!);
  await expect(page.getByTestId('pro-pass-cutoff')).toContainText('It lasts until the end of');
  expect((await call(request, persona, 'pass.status')).data.pass).toBeNull();
  await page.getByRole('button', { name: 'Use my free pass' }).click();
  await expect(page.getByTestId('pro-pass-running')).toContainText('Your free pass is on Band');
  expect((await call(request, persona, 'pass.status')).data.pass.id).toBe(show);
  await page.getByRole('link', { name: 'Continue with Free Logbook' }).click();
  await expect(page).toHaveURL(/\/preferences$/);
});

test('04A the evening show gets the pass, not the matinee of the same day', async ({ page, request, baseURL }) => {
  const persona = PERSONAS.refunded_user;
  const made: Record<string, string> = {};
  for (const startTime of ['19:00', '13:00']) {
    const id = randomUUID();
    const saved = await call(request, persona, 'shows.create', {
      id, kind: 'theatre', date: inDays(40), clientToday: inDays(0), hasTickets: true,
      headliner: { name: 'Summer Sky' }, productionName: 'Summer Sky, or the Very Long Day by the Lake',
      venue: { name: 'Playhouse', city: 'Berkeley', country: 'US' },
      sourceRefs: { startTime, wallet: { serialNumber: id } },
    });
    expect(saved.status, JSON.stringify(saved)).toBe(200);
    made[startTime] = saved.data.id;
  }
  expect(made['13:00']).not.toBe(made['19:00']);
  await page.context().addCookies([
    { name: SESSION_COOKIE, value: await mintSession(persona), url: baseURL! },
  ]);
  await page.goto('/preferences/subscription');
  await page.getByRole('button', { name: 'Preview free pass' }).click();
  const picker = page.getByLabel('Show', { exact: true });
  await expect(picker).toBeVisible();
  const names = await picker.locator('option').allTextContents();
  const matinee = names.filter((name) => /, 1 PM: Summer Sky/.test(name));
  const evening = names.filter((name) => /, 7 PM: Summer Sky/.test(name));
  expect([matinee.length, evening.length]).toEqual([1, 1]);
  await picker.selectOption({ label: evening[0]! });
  await expect(page.getByTestId('pro-pass')).toContainText(', 7 PM, Playhouse');
  await page.getByRole('button', { name: 'Use my free pass' }).click();
  await expect(page.getByTestId('pro-pass-running')).toContainText(', 7 PM, Playhouse');
  expect((await call(request, persona, 'pass.status')).data.pass.id).toBe(made['19:00']);
  expect((await call(request, persona, 'pass.claim', { showId: made['13:00'] })).status).toBe(409);
});

test('00D the same day and night for Pro does cause calls', async ({ request }) => {
  const before = outsideCalls().length;
  await fillLogbook(request, PERSONAS.pro_user);
  await night();
  const hosts = new Set(paidCalls(before).map((c: { host: string }) => c.host));
  expect([...hosts]).toEqual(expect.arrayContaining(['app.ticketmaster.com', 'api.setlist.fm', 'places.googleapis.com']));
});
