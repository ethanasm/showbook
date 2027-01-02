import { expect, type Page, type Route } from '@playwright/test';

// What the ticket-review specs share: a stubbed server, an evening with two
// showings, and captures (IMPORT_SHOTS=<dir>).

export const ID = '11111111-1111-4111-8111-111111111111';
export const SHOW = {
  id: 'show-1', state: 'watching', kind: 'theatre', title: 'Come From Away', venueName: 'Berkeley Playhouse',
  venueCity: 'Berkeley', timeZone: 'America/Los_Angeles', date: '2027-02-20', time: '19:00', seat: null,
  pricePaid: null, ticketCount: 1, notes: 'Meet Maya at the fountain.', saleReminder: true,
};
export const TICKET = {
  title: 'Come From Away', kind: 'theatre', venueName: 'Berkeley Playhouse', venueCity: 'Berkeley',
  date: '2027-02-20', time: null as string | null, seat: 'Orchestra, Row C, Seat 4', price: '48.00', ticketCount: 2,
};
const TIMES = ['13:00', '19:00'].map((time) => ({ time, timeZone: 'America/Los_Angeles' }));
const PENDING = {
  id: ID, receivedAt: new Date('2027-01-02T18:00:00Z'), duplicate: false, unsure: false, headliner: 'Come From Away',
  production_name: 'Come From Away', venue_name: 'Berkeley Playhouse', venue_city: 'Berkeley', venue_state: 'CA',
  date: '2027-02-20', seat: 'Orchestra, Row C, Seat 4', price: '48.00', ticket_count: 2, kind_hint: 'theatre', confidence: 'high',
};

type Edits = { time?: string; price?: string; date?: string; seat?: string };
type Server = { review?: (edits: Edits, choice?: string) => object; refuse?: string; waiting?: number };

/** A receipt with no start time, for a day with two showings. */
export const receipt = (edits: Edits) => {
  const time = edits.time ?? null;
  const evening = time === '19:00';
  return {
    open: true, id: ID, receivedAt: '2027-01-02T18:00:00.000Z',
    step: !time ? 'time' : evening ? 'watch' : 'new',
    seen: `seen-${time}-${edits.price ?? ''}`,
    ticket: { ...TICKET, ...edits, time },
    result: { seat: edits.seat ?? TICKET.seat, price: edits.price ?? TICKET.price, ticketCount: 2 },
    adds: { price: edits.price ?? TICKET.price },
    conflicts: false,
    times: TIMES,
    shows: !time || evening ? [SHOW] : [],
    others: time && !evening ? [SHOW] : [],
  };
};

export async function start(page: Page, { review = receipt, refuse, waiting = 1 }: Server = {}, theme = 'light') {
  const writes: { path: string; input: Record<string, unknown> }[] = [];
  await page.addInitScript((preference) => {
    localStorage.setItem('secureStore::showbook.auth.token', 'web-shim-test-token');
    localStorage.setItem('secureStore::showbook.auth.user', JSON.stringify({ id: 'web-shim-import', email: 'fan@example.com', name: 'Fan', image: null }));
    localStorage.setItem('secureStore::showbook.auth.firstRunComplete', 'true');
    localStorage.setItem('secureStore::showbook.theme.preference', preference);
  }, theme);
  if (process.env.IMPORT_SHOTS) {
    // React Native's web build writes `font-family: Figtree 800` without the
    // quotes a name ending in a number needs, so captures fall back to Arial.
    await page.addInitScript(() => {
      const insert = CSSStyleSheet.prototype.insertRule;
      CSSStyleSheet.prototype.insertRule = function (rule, index) {
        return insert.call(this, rule.replace(/font-family:\s*(Figtree \d+)/g, 'font-family:"$1"'), index);
      };
    });
  }
  await page.route('**/api/trpc/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const procedures = (url.pathname.split('/api/trpc/')[1] ?? '').split(',');
    const raw = request.method() === 'POST' ? request.postData() : url.searchParams.get('input');
    const inputs = raw ? JSON.parse(raw) : {};
    const answers = procedures.map((path, i) => {
      const input = (url.searchParams.get('batch') === '1' ? inputs[i] : inputs)?.json ?? {};
      if (request.method() === 'POST') writes.push({ path, input });
      if (path === refuse) {
        return { error: { json: { message: 'Something went wrong', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path } } } };
      }
      const data: Record<string, unknown> = {
        'emailForwarding.review': review(input.edits ?? {}, input.choice),
        'wallet.review': review(input.edits ?? {}, input.choice),
        'wallet.save': { showId: SHOW.id, changed: false },
        'emailForwarding.status': { configured: true, address: 'tickets+fan@in.example.com', receivedToday: 1, dailyCap: 25 },
        'emailForwarding.pending': { tickets: [PENDING], confirmation: null },
        'emailForwarding.pendingCount': { count: waiting },
        'emailForwarding.importTickets': { imported: 1, matched: 1, failed: 0, missing: 0, changed: 0, showIds: { [ID]: SHOW.id } },
        'emailForwarding.dismiss': { dismissed: 1 },
      };
      return { result: { data: { json: data[path] ?? null } } };
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(url.searchParams.get('batch') === '1' ? answers : answers[0]),
    });
  });
  return writes;
}

export const shoot = async (page: Page, name: string) => {
  if (!process.env.IMPORT_SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${process.env.IMPORT_SHOTS}/${name}.png` });
};
export const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll('body *')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > document.documentElement.clientWidth + 1;
      }).length,
    ),
  ).toBe(0);

/** The browser ignores the phone's text size, so set 130% by hand. */
export const largerText = (page: Page) =>
  page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('[dir="auto"]')) {
      const { fontSize, lineHeight } = getComputedStyle(el);
      el.style.fontSize = `${parseFloat(fontSize) * 1.3}px`;
      if (lineHeight !== 'normal') el.style.lineHeight = `${parseFloat(lineHeight) * 1.3}px`;
    }
  });
