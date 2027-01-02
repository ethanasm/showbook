import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { assertSavedOnce } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { deliverEmail, modelAnswers } from './stack.mjs';

/**
 * 02A, the Wallet half: a pass shared on the phone and the receipt for the same
 * seats, in either order, end as one show with one price. The phone's part is
 * its two calls; its screen is tested in apps/mobile/web-tests.
 */

const fan = PERSONAS.pro_user;

test.afterEach(() => modelAnswers(null));

for (const first of ['pass', 'receipt'] as const) {
  test(`02A a Wallet pass and its receipt make one show, the ${first} first`, async ({ browser, baseURL, request }) => {
    const headers = { authorization: `Bearer ${await mintSession(fan)}`, cookie: `${SESSION_COOKIE}=` };
    const call = async (procedure: string, json: object = {}) => {
      const answer = await request.post(`/api/trpc/${procedure}`, { headers, data: { json } });
      expect(answer.status(), await answer.text()).toBe(200);
      return (await answer.json()).result.data.json;
    };
    const ask = async (procedure: string, json: object) => {
      const answer = await request.get(`/api/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify({ json }))}`, { headers });
      expect(answer.status(), await answer.text()).toBe(200);
      return (await answer.json()).result.data.json;
    };

    const tag = randomUUID().slice(0, 8);
    const show = { headliner: `Singer ${tag}`, venue: `Hall ${tag}`, city: 'Berkeley', date: '2035-02-20' };
    const id = randomUUID();
    const notes = `Meet at the fountain ${tag}`;
    await call('shows.create', {
      id, kind: 'concert', headliner: { name: show.headliner },
      venue: { name: show.venue, city: show.city, country: 'US' }, date: show.date, notes, hasTickets: false,
    });

    const pass = {
      serialNumber: `w-${tag}`, passTypeIdentifier: 'pass.com.example', title: show.headliner, venueName: show.venue,
      date: show.date, time: '19:00', seat: 'Section 101 · Row C · Seat 4',
    };
    const sharePass = async (step: string) => {
      const review = await ask('wallet.review', { pass });
      expect([review.open, review.step, review.shows[0]?.id]).toEqual([true, step, id]);
      const save = { id: randomUUID(), pass, seen: review.seen };
      // The phone didn't hear back, so it was sent twice.
      const answers = await Promise.all([call('wallet.save', save), call('wallet.save', save)]);
      for (const answer of answers) expect(answer.showId === id || answer.changed).toBe(true);
      expect(answers.some((answer) => answer.showId === id)).toBe(true);
    };
    const forward = async (step: string) => {
      const { address } = await call('emailForwarding.enable');
      modelAnswers({
        headliner: show.headliner, production_name: null, venue_name: show.venue, venue_city: 'Berkeley', venue_state: 'California',
        date: show.date, time: '19:00', seat: 'Section 101, Row C, Seats 4, 5', price: '$48.00', ticket_count: 2, kind_hint: 'concert', confidence: 'high',
      });
      const body = `Your order ${tag} is confirmed. You have 2 tickets.\nSection 101, Row C, Seats 4, 5. Total $48.00`;
      expect(await deliverEmail(address, { subject: 'Your order confirmation', body, id: randomUUID() })).toMatchObject({ status: 200 });
      const { tickets } = await ask('emailForwarding.pending', {});
      const ticket = tickets.find((t: { headliner: string }) => t.headliner === show.headliner);
      const review = await ask('emailForwarding.review', { id: ticket.id });
      expect([review.step, review.shows[0]?.id]).toEqual([step, id]);
      await call('emailForwarding.importTickets', { ids: [ticket.id], reviewed: { [ticket.id]: review.seen } });
    };

    if (first === 'pass') {
      await sharePass('watch');
      await assertSavedOnce(fan, { ...show, id, state: 'ticketed', seat: pass.seat, price_paid: null, ticket_count: 1, notes });
      await forward('adds');
    } else {
      await forward('watch');
      await sharePass('same');
    }
    const seat = first === 'pass' ? pass.seat : 'Section 101, Row C, Seats 4, 5';
    const stored = { ...show, id, state: 'ticketed', seat, price_paid: '48.00', ticket_count: 2, notes };
    await assertSavedOnce(fan, stored);
    // Shared again the next day.
    await sharePass('same');
    await assertSavedOnce(fan, stored);

    // On another device.
    const context = await browser.newContext({ baseURL });
    await context.addCookies([{ name: SESSION_COOKIE, value: await mintSession(fan), url: baseURL!, httpOnly: true, sameSite: 'Lax' }]);
    const page = await context.newPage();
    await page.goto(`/shows/${id}`);
    await expect(page.getByText(seat).first()).toBeVisible();
    await expect(page.getByText(notes).first()).toBeVisible();
    await context.close();
  });
}
