import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { assertSavedOnce, storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { deliverEmail, modelAnswers } from './stack.mjs';

/**
 * 02A and 02C, the receipt half: mail comes in through the real endpoint, a
 * person adds it on the website, and the show they were watching becomes the
 * ticket. The model's answer is a stand-in; everything else is the app.
 */

const fan = PERSONAS.pro_user;
const tag = randomUUID().slice(0, 8);
const show = { headliner: `Singer ${tag}`, venue: `Hall ${tag}`, city: 'Berkeley', date: '2035-02-20' };
const receipt = {
  headliner: show.headliner.toUpperCase(), production_name: null,
  venue_name: show.venue, venue_city: 'Berkeley', venue_state: 'California',
  date: show.date, time: '19:00', seat: 'Row C 4', price: '$48.00', ticket_count: 2,
  kind_hint: 'concert', confidence: 'high',
};
const body = 'Your order is confirmed. You have 2 tickets.\nDoors open 6pm. Section A, Row C, Seat 4. Total $48.00';

/** The ticket emails row in Settings, unfolded. */
async function openTickets(page: Page) {
  const list = page.getByTestId('forwarding-pending');
  if (!(await list.isVisible())) await page.getByRole('button', { name: /Ticket emails/ }).click();
  await expect(list).toBeVisible();
}

test.afterEach(() => modelAnswers(null));

test('02A a forwarded receipt turns the watched show into the ticket, once', async ({ browser, baseURL, request }) => {
  const call = async (procedure: string, json: object = {}) => {
    const answer = await request.post(`/api/trpc/${procedure}`, {
      headers: { authorization: `Bearer ${await mintSession(fan)}`, cookie: `${SESSION_COOKIE}=` },
      data: { json },
    });
    expect(answer.status(), await answer.text()).toBe(200);
    return (await answer.json()).result.data.json;
  };
  const session = async (): Promise<Page> => {
    const context = await browser.newContext({ baseURL });
    await context.addCookies([
      { name: SESSION_COOKIE, value: await mintSession(fan), url: baseURL!, httpOnly: true, sameSite: 'Lax' },
    ]);
    return context.newPage();
  };

  const showId = randomUUID();
  const notes = `Meet at the fountain ${tag}`;
  await call('shows.create', {
    id: showId, kind: 'concert', headliner: { name: show.headliner },
    venue: { name: show.venue, city: show.city, country: 'US' }, date: show.date, notes, hasTickets: false,
  });
  const { address } = await call('emailForwarding.enable');

  // The model is down: the sender is told to try again. The person sees that it came.
  const mail = { subject: 'Your order confirmation', body, id: randomUUID() };
  modelAnswers('down');
  expect((await deliverEmail(address, mail)).status).toBe(503);
  const waiting = await session();
  await waiting.goto('/preferences');
  await waiting.getByRole('button', { name: /Ticket emails/ }).click();
  await waiting.getByTestId('forwarding-unread').getByRole('link').click();
  await expect(waiting.getByRole('heading', { name: 'Still waiting for details' })).toBeVisible();
  await expect(waiting.getByText('Your shows are unchanged')).toBeVisible();
  for (const [size, width, height] of [['desktop', 1440, 960], ['phone', 390, 844], ['ipad', 820, 1180]] as const) {
    if (!process.env.IMPORT_SHOTS) break;
    await waiting.setViewportSize({ width, height });
    await waiting.screenshot({ path: `${process.env.IMPORT_SHOTS}/${size}-unread.png` });
  }
  // Forwarded once more while the model is still down: one waiting email, not two.
  expect((await deliverEmail(address, { ...mail, id: randomUUID() })).status).toBe(503);
  await waiting.getByRole('button', { name: 'Check again' }).click();
  await expect(waiting.getByText('Nothing new yet.')).toBeVisible();

  modelAnswers(receipt);
  // Delivered twice by the mail server, then forwarded again by hand.
  expect(await deliverEmail(address, mail)).toMatchObject({ status: 200, action: 'accept' });
  // The open page moves on to the ticket's review.
  await waiting.getByRole('button', { name: 'Check again' }).click();
  await waiting.waitForURL(/\/add\/import\/[0-9a-f-]{36}$/);
  await expect(waiting.getByRole('heading', { name: 'Review tickets' })).toBeVisible();
  await waiting.close();
  expect(await deliverEmail(address, mail)).toMatchObject({ status: 200, action: 'accept' });
  expect(await deliverEmail(address, { ...mail, id: randomUUID() })).toMatchObject({ status: 200, action: 'accept' });
  await assertSavedOnce(fan, { ...show, id: showId, state: 'watching', seat: null });

  const page = await session();
  await page.goto('/preferences');
  await openTickets(page);
  await expect(page.getByTestId('forwarding-pending')).toContainText('1 forwarded ticket to review');
  await page.getByRole('button', { name: 'Add selected (1)' }).click();
  await expect(page.getByTestId('forwarding-pending')).toHaveCount(0);

  const ticket = { ...show, id: showId, state: 'ticketed', seat: 'Row C 4', price_paid: '48.00', ticket_count: 2, notes };
  await assertSavedOnce(fan, ticket);

  // The same receipt a day later, and the matinee's own ticket.
  await deliverEmail(address, { ...mail, id: randomUUID() });
  modelAnswers({ ...receipt, time: '13:00', seat: 'Row M 1' });
  await deliverEmail(address, { ...mail, id: randomUUID() });
  await page.reload();
  await openTickets(page);
  // The repeat is there but not ticked, since it would change nothing.
  await expect(page.getByTestId('forwarding-pending')).toContainText('2 forwarded tickets to review');
  await page.getByRole('button', { name: 'Add selected (1)' }).click();
  await expect(page.getByTestId('forwarding-pending')).toContainText('1 forwarded ticket to review');
  await expect.poll(async () => (await storedShows(fan)).filter((s) => s.date === show.date).length).toBe(2);
  const all = (await storedShows(fan)).filter((s) => s.date === show.date);
  expect(all.map((s) => [s.id === showId, s.seat, s.price_paid]).sort()).toEqual([[false, 'Row M 1', '48.00'], [true, 'Row C 4', '48.00']]);

  // A venue by another name may be another place, so that one is the person's
  // call: no tick, no "Already added", and it can be ticked.
  const second = `Second ${tag}`;
  await call('shows.create', {
    id: randomUUID(), kind: 'concert', headliner: { name: second },
    venue: { name: show.venue, city: show.city, country: 'US' }, date: '2035-03-01', hasTickets: false,
  });
  modelAnswers({ ...receipt, headliner: second, venue_name: `Annex ${tag}`, date: '2035-03-01' });
  await deliverEmail(address, { ...mail, id: randomUUID() });
  await page.reload();
  await openTickets(page);
  const unsure = page.getByTestId('forwarding-pending').locator('label', { hasText: second });
  await expect(unsure.getByRole('checkbox')).not.toBeChecked();
  await expect(unsure.getByText('Already added')).toHaveCount(0);
  await unsure.click();
  await expect(unsure.getByRole('checkbox')).toBeChecked();
  await expect(page.getByRole('button', { name: 'Add selected (1)' })).toBeVisible();

  const fresh = await session();
  await fresh.goto(`/shows/${showId}`);
  await expect(fresh.getByText('Row C 4').first()).toBeVisible();
});
