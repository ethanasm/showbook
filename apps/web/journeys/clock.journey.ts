import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
// By path: loaded as `@showbook/shared` from a module, its names don't resolve.
import { todayInTimeZone } from '../../../packages/shared/src/utils/add-show-timing';
import { addDays, instantInZone } from '../../../packages/shared/src/utils/venue-time';
import { storedShows } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { runJob, setClock } from './stack.mjs';

/** 00C: the night ends by the venue's clock, in the app's own job worker. */

const user = PERSONAS.pro_user;
const LA = 'America/Los_Angeles';

test.afterEach(() => setClock(0));

async function create(request: APIRequestContext, input: object): Promise<string> {
  const id = randomUUID();
  const answer = await request.post('/api/trpc/shows.create', {
    headers: { authorization: `Bearer ${await mintSession(user)}`, cookie: `${SESSION_COOKIE}=` },
    data: { json: { id, ...input } },
  });
  expect(answer.status(), await answer.text()).toBe(200);
  return id;
}

/** Sets the server's clock to an instant, from the real time now. */
const travelTo = (instant: Date) => setClock(`${instant.getTime() - Date.now()}ms`);

test('00C a late show in Los Angeles outlives UTC midnight and local midnight', async ({ request }) => {
  const tonight = todayInTimeZone(LA);
  const show = {
    kind: 'comedy',
    venue: { name: `Late Room ${randomUUID().slice(0, 8)}`, city: 'Los Angeles', country: 'US', lat: 34.05, lng: -118.24 },
    date: tonight,
    clientToday: tonight,
  };
  const ticket = await create(request, { ...show, headliner: { name: 'Ticket' }, hasTickets: true });
  const watch = await create(request, { ...show, headliner: { name: 'Watch' }, hasTickets: false });
  const states = async () => {
    const all = await storedShows(user);
    return [ticket, watch].map((id) => all.find((s) => s.id === id)?.state ?? 'deleted');
  };
  expect(await states()).toEqual(['ticketed', 'watching']);

  const morning = addDays(tonight, 1);
  for (const moment of [
    new Date(`${morning}T00:30:00Z`), // UTC midnight has passed, and it is still afternoon there
    instantInZone(morning, '00:15', LA),
  ]) {
    await travelTo(moment);
    expect((await runJob('shows/nightly')).state).toBe('completed');
    expect(await states(), moment.toISOString()).toEqual(['ticketed', 'watching']);
  }

  await travelTo(instantInZone(morning, '04:05', LA));
  expect((await runJob('shows/nightly')).state).toBe('completed');
  expect(await states()).toEqual(['past', 'deleted']);
});
