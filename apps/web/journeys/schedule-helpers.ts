import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { knownToSeller, listedShow } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { runJob, sellerLists } from './stack.mjs';

export type Persona = (typeof PERSONAS)[keyof typeof PERSONAS];

/** One concert as Ticketmaster lists it. */
export function listing(tag: string, localDate: string, status = 'onsale') {
  return {
    id: `event-${tag}`,
    name: `Mover ${tag}`,
    url: `https://www.ticketmaster.com/mover/event/${tag}`,
    dates: { start: { localDate, localTime: '20:00:00' }, timezone: 'America/Los_Angeles', status: { code: status } },
    classifications: [
      { primary: true, segment: { id: 'KZFzniwnSyZfZ7v7nJ', name: 'Music' }, genre: { id: 'g', name: 'Rock' } },
    ],
    _embedded: {
      venues: [
        {
          id: `venue-${tag}`, name: `Theater ${tag}`, timezone: 'America/Los_Angeles',
          city: { name: 'Oakland' }, state: { name: 'California', stateCode: 'CA' }, country: { name: 'US', countryCode: 'US' },
        },
      ],
      attractions: [{ id: `act-${tag}`, name: `Mover ${tag}` }],
    },
  };
}

/** The nightly read of Ticketmaster. */
export async function readSeller(...events: object[]) {
  sellerLists(events);
  expect((await runJob('discover/ingest')).state).toBe('completed');
}

export async function call(request: APIRequestContext, persona: Persona, procedure: string, json: object = {}, status = 200) {
  const answer = await request.post(`/api/trpc/${procedure}`, {
    headers: { authorization: `Bearer ${await mintSession(persona)}`, cookie: `${SESSION_COOKIE}=` },
    data: { json },
  });
  expect(answer.status(), await answer.text()).toBe(status);
  return (await answer.json()).result?.data.json;
}

export async function signIn(browser: Browser, baseURL: string, persona: Persona, options: object = {}): Promise<Page> {
  const context = await browser.newContext({ baseURL, ...options });
  await context.addCookies([
    { name: SESSION_COOKIE, value: await mintSession(persona), url: baseURL, httpOnly: true, sameSite: 'Lax' },
  ]);
  return context.newPage();
}

/** Somebody with a ticket to a show they found in Discover. Its id. */
export async function ticketToListed(request: APIRequestContext, persona: Persona, tag: string, date: string): Promise<string> {
  // A past night there makes the venue one they have been to and follow.
  await call(request, persona, 'shows.create', {
    id: randomUUID(), kind: 'concert', headliner: { name: `Earlier ${tag}` },
    venue: { name: `Theater ${tag}`, city: 'Oakland', country: 'US' }, date: '2024-05-04', hasTickets: false,
  });
  await call(request, persona, 'venues.follow', { venueId: await knownToSeller(`Theater ${tag}`, `venue-${tag}`) });
  await readSeller(listing(tag, date));
  const { id: announcementId } = (await listedShow(`Mover ${tag}`))!;
  const show = await call(request, persona, 'discover.watchlist', { announcementId });
  await call(request, persona, 'shows.updateState', { showId: show.id, newState: 'ticketed', seat: 'Balcony D 101', pricePaid: '88.00', ticketCount: 2 });
  return show.id;
}

/** The one entry about a show in a feed, unfolded, by property. */
export async function calendarEntry(url: string, showId: string) {
  const answer = await fetch(url);
  expect(answer.status).toBe(200);
  const entries = (await answer.text()).replaceAll('\r\n ', '').split('BEGIN:VEVENT').filter((e) => e.includes(showId));
  expect(entries).toHaveLength(1);
  const value = (key: string) => new RegExp(`^${key}(?:;[^:]*)?:(.*)$`, 'm').exec(entries[0]!)?.[1]?.trim();
  return { uid: value('UID'), sequence: Number(value('SEQUENCE')), start: value('DTSTART'), status: value('STATUS') };
}
