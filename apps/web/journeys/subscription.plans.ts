import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
import { storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { databaseUrl, setClock } from './stack.mjs';

/**
 * 04C on the built app: getting Pro, leaving it and looking for a purchase,
 * with the pretend store. What the stores themselves report is replayed
 * against a fake Stripe and RevenueCat in `billing.integration.test.ts`.
 */

type Persona = (typeof PERSONAS)[keyof typeof PERSONAS];
const SUBSCRIPTION = '/preferences/subscription';
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test.describe.configure({ mode: 'serial' });
test.afterEach(() => setClock(0));

async function inDatabase<T>(work: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    return await work(sql);
  } finally {
    await sql.end();
  }
}

async function post(request: APIRequestContext, persona: Persona, procedure: string, input: object) {
  const answer = await request.post(`/api/trpc/${procedure}`, {
    headers: { authorization: `Bearer ${await mintSession(persona)}`, cookie: `${SESSION_COOKIE}=` },
    data: { json: input },
  });
  expect(answer.status(), await answer.text()).toBe(200);
  return (await answer.json()).result.data.json;
}

const signIn = async (page: Page, persona: Persona, baseURL: string | undefined) => {
  await page.setExtraHTTPHeaders({ 'cf-ipcountry': 'US' });
  await page.context().addCookies([{ name: SESSION_COOKIE, value: await mintSession(persona), url: baseURL! }]);
};

const saveShow = (request: APIRequestContext, persona: Persona, title: string, date: string, notes?: string) =>
  post(request, persona, 'shows.create', {
    id: randomUUID(), kind: 'concert', date, clientToday: inDays(0), hasTickets: true,
    headliner: { name: title }, venue: { name: 'Fox Theater', city: 'Oakland', country: 'US' }, notes,
  });

async function followed(persona: Persona, artists: number, places: number): Promise<void> {
  await inDatabase(async (sql) => {
    for (let i = 1; i <= artists; i += 1) {
      const [{ id }] = await sql`INSERT INTO performers (name) VALUES (${`Followed Artist ${i}`}) RETURNING id`;
      await sql`INSERT INTO user_performer_follows (user_id, performer_id, followed_at)
        VALUES (${persona.id}, ${id}, now() - ${i} * interval '1 hour')`;
    }
    for (let i = 1; i <= places; i += 1) {
      const [{ id }] = await sql`INSERT INTO venues (name, city, country)
        VALUES (${`Followed Room ${i}`}, 'Oakland', 'US') RETURNING id`;
      await sql`INSERT INTO user_venue_follows (user_id, venue_id, followed_at)
        VALUES (${persona.id}, ${id}, now() - ${i} * interval '1 hour')`;
    }
  });
}

test('04C leaving checkout changes nothing, buying opens Pro, and a failed renewal leaves the logbook', async ({
  page, request, baseURL,
}) => {
  const persona = PERSONAS.free_user;
  await saveShow(request, persona, 'Kept Band', '2024-05-01', 'Sang along to all of it');
  await followed(persona, 4, 2);
  await signIn(page, persona, baseURL);
  const before = await storedShows(persona);

  await page.goto(`${SUBSCRIPTION}/review?plan=yearly`);
  await page.getByRole('link', { name: 'Cancel checkout' }).click();
  await expect(page.getByTestId('checkout-cancelled')).toContainText('Your access is unchanged');
  // Stripe's own way back leads to the same place.
  await page.goto('/subscribe?checkout=cancelled');
  await expect(page.getByTestId('checkout-cancelled')).toBeVisible();
  await page.getByRole('link', { name: 'Review plans' }).click();
  await expect(page.getByTestId('pro-paywall')).toBeVisible();

  await page.getByRole('link', { name: 'Restore purchases' }).click();
  await page.getByRole('button', { name: 'Check purchases' }).click();
  await expect(page.getByTestId('restore-none')).toContainText('Check your account');

  await page.goto(`${SUBSCRIPTION}/review?plan=yearly`);
  await page.getByRole('button', { name: /^Start free trial/ }).click();
  const card = page.getByTestId('plan-subscription');
  await expect(card).toContainText('Showbook Pro');
  // An old link to a checkout that was left can't say that Pro is off.
  await page.goto(`${SUBSCRIPTION}?checkout=interrupted`);
  await expect(card).toContainText('Free trial. The first charge is on');

  await post(request, persona, 'subscription.testEvent', { event: 'payment_failed' });
  await page.reload();
  await expect(card).toContainText('Renewal unsuccessful');
  await expect(card).toContainText('Free Logbook');
  expect(await storedShows(persona)).toEqual(before);

  await page.getByRole('link', { name: 'Choose active follows' }).click();
  const follows = page.getByRole('main').getByTestId('active-follows');
  const on = follows.getByRole('button', { pressed: true });
  await expect(on).toHaveText(['Followed Artist 1', 'Followed Artist 2', 'Followed Artist 3', 'Followed Room 1']);
  await follows.getByRole('button', { name: 'Followed Artist 4' }).click();
  await expect(follows.getByRole('alert').filter({ hasText: 'Choose' })).toHaveText('Choose up to 3 artists.');
  await expect(follows.getByRole('button', { name: 'Keep my selection' })).toBeDisabled();
  await follows.getByRole('button', { name: 'Followed Artist 1' }).click();
  // A save that fails says so once, and leaves the button free to try again.
  const keep = follows.getByRole('button', { name: 'Keep my selection' });
  const saving = /\/api\/trpc\/[^?]*follows\.setActive/;
  const failures = [
    { width: 390, fail: (route: Route) => route.abort('connectionreset') },
    { width: 320, fail: (route: Route) => route.fulfill({ status: 503, body: 'Unavailable' }) },
  ];
  for (const { width, fail } of failures) {
    await page.setViewportSize({ width, height: 844 });
    await page.route(saving, fail, { times: 1 });
    await keep.click();
    await expect(follows.getByRole('alert')).toContainText("That didn't save");
    await page.waitForTimeout(600); // a notification would have slid in by now, and leaves after 4 s
    expect(await page.locator('[data-sonner-toast]').count()).toBe(0);
    await keep.click({ trial: true, timeout: 1_000 });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await keep.click();
  await expect(card).toBeVisible();
  await page.goto(`${SUBSCRIPTION}/follows`);
  await expect(on).toHaveText(['Followed Artist 2', 'Followed Artist 3', 'Followed Artist 4', 'Followed Room 1']);

  await post(request, persona, 'subscription.testEvent', { event: 'payment_fixed' });
  await page.goto(`${SUBSCRIPTION}/follows`);
  await expect(follows).toContainText('everything you follow is active');
});

test('04C two stores are told apart, and Pro lasts as long as either', async ({ page, baseURL }) => {
  const persona = PERSONAS.other_user;
  const stripe = (values: { days: number; refunded: string[] }) =>
    inDatabase((sql) => sql`UPDATE user_subscriptions SET expires_at = now() + ${values.days} * interval '1 day',
      will_renew = ${values.days > 0}, refunded_ids = ${values.refunded} WHERE user_id = ${persona.id} AND store = 'stripe'`);
  await inDatabase((sql) => sql`INSERT INTO user_subscriptions
    (user_id, store, sandbox, product_id, period_started_at, expires_at, will_renew)
    VALUES (${persona.id}, 'app_store', true, 'showbook_yearly', now(), now() + interval '20 days', true)
    ON CONFLICT (user_id, store, sandbox) DO UPDATE SET expires_at = excluded.expires_at, will_renew = true`);
  await signIn(page, persona, baseURL);
  const card = page.getByTestId('plan-subscription');
  await page.goto(SUBSCRIPTION);
  await expect(card).toContainText('overlapping renewals');
  await expect(card).toContainText('Manage Apple subscription');
  await expect(card).toContainText('Manage web subscription');

  await stripe({ days: -1, refunded: ['sub_journey_two'] });
  await page.reload();
  await expect(card).toContainText('Your web purchase was refunded. Your Apple subscription is still active.');

  // Ended by the clock, with nobody reporting it: a renewal may be a day late, not more.
  await setClock('+20.5d');
  await page.reload();
  await expect(card).toBeVisible();
  await setClock('+22d');
  await page.reload();
  await expect(page.getByTestId('pro-paywall')).toBeVisible();
  await stripe({ days: 30, refunded: [] });
});

test('04C a lifetime account has nothing to renew or manage', async ({ page, baseURL }) => {
  await signIn(page, PERSONAS.lifetime_user, baseURL);
  await page.goto(SUBSCRIPTION);
  const card = page.getByTestId('plan-subscription');
  await expect(card).toContainText('Your access continues without renewal.');
  await expect(card).not.toContainText('Manage');
});

test('04A the pass is previewed and used from the show itself, and ends by the clock', async ({ page, request, baseURL }) => {
  const persona = PERSONAS.legacy_user;
  // It had Pro. Without it, the pass is still there to use, once.
  await inDatabase((sql) => sql`UPDATE user_subscriptions SET expires_at = now() - interval '5 days', will_renew = false WHERE user_id = ${persona.id}`);
  const show = await saveShow(request, persona, 'Pass Band', inDays(20));
  const other = await saveShow(request, persona, 'Other Band', inDays(25));
  // Matched with setlist.fm, which a prediction needs.
  await inDatabase((sql) => sql`UPDATE performers SET musicbrainz_id = gen_random_uuid()::text WHERE name IN ('Pass Band', 'Other Band')`);
  await signIn(page, persona, baseURL);
  const card = page.getByTestId('show-pass-card');
  await page.goto(`/shows/${show.id}`);
  await expect(card).toContainText('Try Pro on this show. No card required.');
  const songs = page.getByTestId('setlist-tab-cold-needs_pro');
  await page.getByRole('tab', { name: 'Setlist' }).click();
  await expect(songs).toContainText('Predicted setlists come with Pro');
  if (process.env.PLAN_SHOTS) await page.screenshot({ path: `${process.env.PLAN_SHOTS}/web-setlist-free.png`, animations: 'disabled' });
  await songs.getByRole('link', { name: 'See Showbook Pro' }).click();
  await expect(page.getByTestId('pro-paywall')).toBeVisible();
  await page.goto(`/shows/${show.id}`);
  // Back before the preview has loaded, then from the preview itself.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/api\/trpc\/[^?]*pass\.shows/, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  for (const screen of ['pass-loading', 'pass-preview']) {
    await card.getByRole('link', { name: 'Preview coverage' }).click();
    await page.getByTestId(screen).getByRole('link', { name: 'Back' }).click();
    await expect(page).toHaveURL(new RegExp(`/shows/${show.id}$`));
    await expect(card).toBeVisible();
    answer();
  }
  await card.getByRole('link', { name: 'Preview coverage' }).click();
  await page.getByRole('button', { name: 'Activate for this show' }).click();
  await expect(page.getByTestId('pass-active')).toBeVisible();
  await page.goto(`/shows/${show.id}`);
  await expect(card).toContainText('Active through');
  await page.getByRole('tab', { name: 'Setlist' }).click();
  await expect(page.getByTestId(/^setlist-tab-cold-/)).toBeVisible();
  await expect(songs).toBeHidden();
  await page.goto(`/shows/${other.id}`);
  await expect(card).toContainText('Your pass covers Pass Band.');
  await page.getByRole('tab', { name: 'Setlist' }).click();
  await expect(songs).toBeVisible();

  await setClock('+23d');
  await page.goto(`/shows/${other.id}`);
  await expect(card).toContainText('Your free pass has ended.');
  await page.goto(`${SUBSCRIPTION}/pass`);
  await expect(page.getByTestId('pass-ended')).toContainText('No subscription started.');
});
