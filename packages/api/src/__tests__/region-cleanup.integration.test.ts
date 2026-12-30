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
import { eq, inArray } from 'drizzle-orm';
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

  // A venue with no coordinates can't be placed in any region's box, so the
  // trigger keeps its announcements while any active region exists (it might
  // be inside one) and drops them once the last active region is gone. This
  // is the one case the old app-level code handled differently, so it's
  // worth pinning against the trigger directly.
  it('drops a null-coordinate announcement only once no active region remains', async () => {
    const noCoordVenue = fakeUuid(PREFIX, 'nocoordvenue');
    const noCoordAnn = fakeUuid(PREFIX, 'nocoordann');
    await createTestVenue({
      id: noCoordVenue,
      name: 'No coords',
      city: 'Testville',
      latitude: null,
      longitude: null,
    });
    await db.insert(announcements).values({
      id: noCoordAnn,
      venueId: noCoordVenue,
      kind: 'concert',
      headliner: 'Test Headliner',
      showDate: '2030-06-01',
      onSaleStatus: 'on_sale',
      source: 'ticketmaster',
    });
    const present = async () =>
      (
        await db
          .select({ id: announcements.id })
          .from(announcements)
          .where(eq(announcements.id, noCoordAnn))
      ).length === 1;

    // Bob still has an active region, so the ambiguous null-coord row stays.
    await db.insert(userRegions).values(region(BOB_REGION, BOB));
    await callerFor(ALICE).preferences.removeRegion({ regionId: ALICE_REGION });
    assert.equal(await present(), true);

    // Remove Bob's too: no active region remains, so it is genuinely orphaned.
    await callerFor(BOB).preferences.removeRegion({ regionId: BOB_REGION });
    assert.equal(await present(), false);
  });

  // A region exactly at a pole gives cos(lat) = 0 and a degenerate bbox; the
  // trigger must not divide by zero, and other regions still preserve.
  it('handles a pole region (degenerate bbox) without error', async () => {
    const poleRegion = fakeUuid(PREFIX, 'poleregion');
    await db
      .insert(userRegions)
      .values({ ...region(poleRegion, ALICE), latitude: 90, longitude: 0 });
    await callerFor(ALICE).preferences.removeRegion({ regionId: poleRegion });
    // ALICE_REGION (normal, covers the venue) still preserves everything.
    assert.deepEqual(await remaining(), Object.values(ANN).sort());
  });
});
