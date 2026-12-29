/**
 * preferences.removeRegion against a real database: the announcements a
 * removed region leaves behind go, and the ones someone still uses stay.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/region-cleanup.integration.test.ts
 */

import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { inArray } from 'drizzle-orm';
import {
  announcements,
  performers,
  userPerformerFollows,
  userRegions,
  userVenueFollows,
} from '@showbook/db';
import {
  callerFor,
  cleanupByPrefix,
  createTestUser,
  createTestVenue,
  db,
  fakeUuid,
} from './_test-helpers';

const PREFIX = 'aacc6400';
const ALICE = `${PREFIX}-alice`;
const BOB = `${PREFIX}-bob`;
// Mid-Atlantic, so no other suite's region or venue overlaps.
const LAT = 30;
const LNG = -45;

const VENUE = fakeUuid(PREFIX, 'venue');
const FOLLOWED_VENUE = fakeUuid(PREFIX, 'followedvenue');
const HEADLINER = fakeUuid(PREFIX, 'headliner');
const SUPPORT = fakeUuid(PREFIX, 'support');
const ALICE_REGION = fakeUuid(PREFIX, 'aliceregion');
const BOB_REGION = fakeUuid(PREFIX, 'bobregion');

const ANN = {
  plain: fakeUuid(PREFIX, 'annplain'),
  venue: fakeUuid(PREFIX, 'annvenue'),
  headliner: fakeUuid(PREFIX, 'annheadliner'),
  support: fakeUuid(PREFIX, 'annsupport'),
};

function region(id: string, userId: string, active = true) {
  return { id, userId, cityName: 'Testville', latitude: LAT, longitude: LNG, radiusMiles: 25, active };
}

async function remaining(): Promise<string[]> {
  const rows = await db
    .select({ id: announcements.id })
    .from(announcements)
    .where(inArray(announcements.id, Object.values(ANN)));
  return rows.map((r) => r.id).sort();
}

describe('preferences.removeRegion announcement cleanup', () => {
  before(async () => {
    await cleanupByPrefix(PREFIX);
  });

  beforeEach(async () => {
    await cleanupByPrefix(PREFIX);
    await createTestUser(ALICE);
    await createTestUser(BOB);
    for (const id of [VENUE, FOLLOWED_VENUE]) {
      await createTestVenue({ id, name: `Venue ${id}`, city: 'Testville', latitude: LAT, longitude: LNG });
    }
    await db.insert(performers).values([
      { id: HEADLINER, name: `${PREFIX} Headliner` },
      { id: SUPPORT, name: `${PREFIX} Support` },
    ]);
    const base = {
      venueId: VENUE,
      kind: 'concert' as const,
      headliner: 'Test Headliner',
      showDate: '2030-06-01',
      onSaleStatus: 'on_sale' as const,
      source: 'ticketmaster' as const,
    };
    await db.insert(announcements).values([
      { ...base, id: ANN.plain },
      { ...base, id: ANN.venue, venueId: FOLLOWED_VENUE },
      { ...base, id: ANN.headliner, headlinerPerformerId: HEADLINER },
      { ...base, id: ANN.support, supportPerformerIds: [SUPPORT] },
    ]);
    await db.insert(userRegions).values(region(ALICE_REGION, ALICE));
  });

  after(async () => {
    await cleanupByPrefix(PREFIX);
  });

  it('keeps everything while another active region covers the venue', async () => {
    await db.insert(userRegions).values(region(BOB_REGION, BOB));
    await callerFor(ALICE).preferences.removeRegion({ regionId: ALICE_REGION });
    assert.deepEqual(await remaining(), Object.values(ANN).sort());
  });

  it('keeps what any user follows and removes the rest', async () => {
    await db.insert(userVenueFollows).values({ userId: BOB, venueId: FOLLOWED_VENUE });
    await db.insert(userPerformerFollows).values([
      { userId: BOB, performerId: HEADLINER },
      { userId: BOB, performerId: SUPPORT },
    ]);
    await callerFor(ALICE).preferences.removeRegion({ regionId: ALICE_REGION });
    assert.deepEqual(await remaining(), [ANN.venue, ANN.headliner, ANN.support].sort());
  });

  it('removes announcements nobody uses any more', async () => {
    await db.insert(userRegions).values(region(BOB_REGION, BOB, false));
    await callerFor(ALICE).preferences.removeRegion({ regionId: ALICE_REGION });
    assert.deepEqual(await remaining(), []);
  });
});
