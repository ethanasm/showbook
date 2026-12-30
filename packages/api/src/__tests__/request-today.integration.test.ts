/**
 * What is still upcoming goes by the visitor's own day, not the server's.
 * Pago Pago and Kiritimati are 25 hours apart, so their dates always differ:
 * whatever happens on Pago Pago's today is over in Kiritimati.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api test:integration
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  db,
  announcements,
  performers,
  showPerformers,
  shows,
  userVenueFollows,
} from '@showbook/db';
import { todayInTimeZone } from '@showbook/shared';
import { eq } from 'drizzle-orm';
import { appRouter } from '../root';
import { createContext } from '../trpc';
import {
  cleanupByPrefix,
  createTestUser,
  createTestVenue,
  fakeUuid,
} from './_test-helpers';

const PREFIX = 'aabbf0d9';
const USER = `${PREFIX}-user`;
const VENUE = fakeUuid(PREFIX, 'venue');
const PERFORMER = fakeUuid(PREFIX, 'perf');
const SHOW = fakeUuid(PREFIX, 'show');
const ANN = fakeUuid(PREFIX, 'ann');

const WEST = 'Pacific/Pago_Pago';
const EAST = 'Pacific/Kiritimati';

const callerIn = (timeZone: string) =>
  appRouter.createCaller(createContext({ session: { user: { id: USER } }, timeZone }));

describe('the visitor’s day decides what is upcoming', () => {
  before(async () => {
    await cleanupByPrefix(PREFIX);
    await createTestUser(USER);
    await createTestVenue({ id: VENUE, name: `${PREFIX} Hall`, city: 'NYC' });
    await db.insert(performers).values({ id: PERFORMER, name: `${PREFIX} Band` });
    await db.insert(userVenueFollows).values({ userId: USER, venueId: VENUE });
    const tonight = todayInTimeZone(WEST);
    await db.insert(announcements).values({
      id: ANN,
      venueId: VENUE,
      kind: 'concert',
      headliner: `${PREFIX} Band`,
      headlinerPerformerId: PERFORMER,
      showDate: tonight,
      onSaleStatus: 'on_sale',
      source: 'ticketmaster',
    });
    await db.insert(shows).values({
      id: SHOW,
      userId: USER,
      venueId: VENUE,
      kind: 'concert',
      state: 'ticketed',
      date: tonight,
      ticketCount: 1,
    });
    await db
      .insert(showPerformers)
      .values({ showId: SHOW, performerId: PERFORMER, role: 'headliner', sortOrder: 0 });
  });

  after(async () => {
    await db.delete(shows).where(eq(shows.userId, USER));
    await cleanupByPrefix(PREFIX);
  });

  it('in the Discover venue feed', async () => {
    const west = await callerIn(WEST).discover.followedFeed({});
    assert.deepEqual(west.items.map((i) => i.id), [ANN]);
    const east = await callerIn(EAST).discover.followedFeed({});
    assert.deepEqual(east.items, []);
  });

  it('in the venue and artist counts', async () => {
    const counts = async (zone: string) => {
      const caller = callerIn(zone);
      const venue = (await caller.venues.list()).find((v) => v.id === VENUE);
      const artist = (await caller.performers.list()).find((p) => p.id === PERFORMER);
      return {
        venue: [venue?.pastShowsCount, venue?.futureShowsCount],
        artist: [artist?.pastShowsCount, artist?.futureShowsCount],
      };
    };
    assert.deepEqual(await counts(WEST), { venue: [0, 1], artist: [0, 1] });
    assert.deepEqual(await counts(EAST), { venue: [1, 0], artist: [1, 0] });
  });
});
