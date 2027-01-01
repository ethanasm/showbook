/** `/api/venue-photo/[venueId]`: who gets a Google photo, and who pays for it. */

import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_USER_ID } from '@showbook/shared';

type Venue = { photoUrl: string | null; googlePlaceId: string | null; ticketmasterVenueId: null };

let userId = '';
let venue: Venue;
/** Every charge, lookup and fetch, in order. */
let steps: string[] = [];

mock.module('@/auth', { namedExports: { auth: async () => ({ user: { id: userId } }) } });
mock.module('@/lib/subscription-gate', { namedExports: { subscriptionRefusal: async () => null } });
mock.module('@showbook/db', {
  namedExports: {
    db: {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => [venue] }) }) }),
      update: () => ({ set: () => ({ where: async () => undefined }) }),
    },
    eq: () => undefined,
    venues: {},
  },
});
mock.module('@showbook/api', {
  namedExports: {
    accessPolicyOn: () => false,
    covers: () => true,
    getAccess: async () => ({ tier: 'pro' }),
    PlanRequiredError: class extends Error {},
    runForTarget: (_target: unknown, fn: () => unknown) => fn(),
    chargePaidCall: async (sku: string) => void steps.push(`charge ${sku}`),
    getPlacePhotoMediaUrl: (name: string) => `https://places.googleapis.com/v1/${name}/media`,
    getPlacePhotoName: async () => {
      steps.push('lookup');
      return 'places/1/photos/new';
    },
    getVenue: async () => null,
    isDailyLimitError: () => false,
    isUserActive: async () => true,
    runAsUserId: async (_id: string, fn: () => unknown) => fn(),
    selectBestImage: () => null,
    UnknownCostActorError: class extends Error {},
  },
});

const realFetch = globalThis.fetch;
let GET: (req: Request, ctx: { params: Promise<{ venueId: string }> }) => Promise<Response>;

before(async () => {
  ({ GET } = await import('../../app/api/venue-photo/[venueId]/route'));
  globalThis.fetch = (async (url: string) => {
    steps.push(`fetch ${new URL(url).hostname}`);
    return new Response('bytes', { headers: { 'content-type': 'image/jpeg' } });
  }) as unknown as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  steps = [];
});

const load = (as: string, photo: Partial<Venue>) => {
  userId = as;
  venue = { photoUrl: null, googlePlaceId: null, ticketmasterVenueId: null, ...photo };
  return GET(new Request('https://showbook.test/api/venue-photo/v1'), {
    params: Promise.resolve({ venueId: 'v1' }),
  });
};

describe('GET /api/venue-photo/[venueId]', () => {
  for (const photo of [{ photoUrl: 'places/1/photos/2' }, { googlePlaceId: 'place-1' }]) {
    it(`gives the demo a 404 and asks Google nothing (${Object.keys(photo)[0]})`, async () => {
      const res = await load(DEMO_USER_ID, photo);
      assert.equal(res.status, 404);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.deepEqual(steps, []);
    });
  }

  it("gives the demo a venue's free picture without swapping it for a paid one", async () => {
    const res = await load(DEMO_USER_ID, {
      photoUrl: 'https://s1.ticketm.net/a.jpg',
      googlePlaceId: 'place-1',
    });
    assert.equal(res.status, 200);
    assert.deepEqual(steps, ['fetch s1.ticketm.net']);
  });

  it('charges anyone else, then loads the Google photo', async () => {
    const res = await load('user-1', { photoUrl: 'places/1/photos/2', googlePlaceId: 'place-1' });
    assert.equal(res.status, 200);
    assert.deepEqual(steps, ['charge places.photo', 'fetch places.googleapis.com']);
  });
});
