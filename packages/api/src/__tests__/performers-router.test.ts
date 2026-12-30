/**
 * Unit tests for the performers tRPC router. Replaces the integration
 * variant that hung against the e2e DB during cleanup.
 *
 * Coverage focus: the early-throw paths (NOT_FOUND, FORBIDDEN, zod
 * min(1)), the rename trim, and the searchExternal swallow-error path.
 * The orphan-announcement cleanup logic is already exercised in
 * performer-unfollow-cleanup.test.ts.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { performersRouter } from '../routers/performers';
import { makeFakeDb, fakeCtx, type FakeDb } from './_fake-db';
import { installFakeSender } from './_fake-sender';

// unfollow's last-follower branch releases the performer's ingest dedupe
// slot, which goes through the job queue's pg-boss client.
const sender = installFakeSender();

function caller(db: FakeDb, userId = 'test-user') {
  return performersRouter.createCaller(fakeCtx(db, userId) as never);
}

describe('performersRouter (unit)', () => {
  describe('detail', () => {
    it('throws NOT_FOUND when the performer row does not exist', async () => {
      const db = makeFakeDb({ selectResults: [[]] });
      await assert.rejects(
        () =>
          caller(db).detail({
            performerId: '00000000-0000-0000-0000-000000000000',
          }),
        (err: unknown) =>
          err instanceof TRPCError && err.code === 'NOT_FOUND',
      );
    });

    it('returns the performer with isFollowed and stats when found', async () => {
      const performer = {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Test Artist',
        imageUrl: 'https://commons.wikimedia.org/wiki/Special:Redirect/file/A.jpg?width=600',
        musicbrainzId: null,
        ticketmasterAttractionId: null,
      };
      const db = makeFakeDb({
        selectResults: [
          [performer],
          [{ performerId: performer.id }],
          [{ showCount: 3, firstSeen: '2020-01-01', lastSeen: '2024-01-01' }],
          [], // no per-user name alias
        ],
      });
      const result = await caller(db).detail({ performerId: performer.id });
      assert.equal(result.id, performer.id);
      assert.equal(result.isFollowed, true);
      assert.equal(result.showCount, 3);
      assert.equal(result.firstSeen, '2020-01-01');
      assert.equal(result.photoCredit?.sourceUrl, 'https://commons.wikimedia.org/wiki/File:A.jpg');
      assert.equal(result.lastSeen, '2024-01-01');
      // No alias: resolved name is canonical, nothing to reset.
      assert.equal(result.name, 'Test Artist');
      assert.equal(result.canonicalName, 'Test Artist');
      assert.equal(result.hasCustomName, false);
      assert.equal(result.customName, null);
    });

    it('resolves the per-user alias and exposes the canonical name for reset', async () => {
      const performer = {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Canonical Name',
        imageUrl: null,
        musicbrainzId: null,
        ticketmasterAttractionId: null,
      };
      const db = makeFakeDb({
        selectResults: [
          [performer],
          [], // not followed
          [{ showCount: 1 }],
          [{ performerId: performer.id, customName: 'My Alias' }],
        ],
      });
      const result = await caller(db).detail({ performerId: performer.id });
      assert.equal(result.name, 'My Alias');
      assert.equal(result.canonicalName, 'Canonical Name');
      assert.equal(result.hasCustomName, true);
      assert.equal(result.customName, 'My Alias');
    });

    it('returns isFollowed=false when no follow row exists', async () => {
      const performer = {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Other Artist',
        imageUrl: null,
        musicbrainzId: null,
        ticketmasterAttractionId: null,
      };
      const db = makeFakeDb({
        selectResults: [[performer], [], [{ showCount: 0 }], []],
      });
      const result = await caller(db).detail({ performerId: performer.id });
      assert.equal(result.isFollowed, false);
    });
  });

  describe('search', () => {
    it('rejects empty query (zod min(1))', async () => {
      const db = makeFakeDb();
      await assert.rejects(() => caller(db).search({ query: '' }));
    });
  });

  describe('rename', () => {
    it('throws FORBIDDEN when caller has no follow and no show stake', async () => {
      const db = makeFakeDb({ selectResults: [[], []] });
      await assert.rejects(
        () =>
          caller(db).rename({
            performerId: '33333333-3333-4333-8333-333333333333',
            name: 'New Name',
          }),
        (err: unknown) =>
          err instanceof TRPCError && err.code === 'FORBIDDEN',
      );
    });

    it('trims whitespace and writes a per-user alias when caller follows', async () => {
      const performerId = '44444444-4444-4444-8444-444444444444';
      // rename now upserts into user_performer_names (an alias) rather than
      // mutating the shared performers.name, and returns the alias.
      const db = makeFakeDb({
        selectResults: [[{ performerId }]], // follow stake found
        insertResults: [[{ customName: 'Trimmed' }]],
      });
      const result = await caller(db).rename({
        performerId,
        name: '   Trimmed   ',
      });
      assert.equal(result.id, performerId);
      assert.equal(result.name, 'Trimmed');
      assert.equal(result.customName, 'Trimmed');
    });
  });

  describe('resetName', () => {
    it('throws FORBIDDEN when caller has no stake', async () => {
      const db = makeFakeDb({ selectResults: [[], []] });
      await assert.rejects(
        () =>
          caller(db).resetName({
            performerId: '66666666-6666-4666-8666-666666666666',
          }),
        (err: unknown) => err instanceof TRPCError && err.code === 'FORBIDDEN',
      );
    });

    it('clears the alias and returns the canonical name', async () => {
      const performerId = '77777777-7777-4777-8777-777777777777';
      const db = makeFakeDb({
        // follow stake found, then the canonical performer row
        selectResults: [[{ performerId }], [{ name: 'Canonical' }]],
      });
      const result = await caller(db).resetName({ performerId });
      assert.equal(result.id, performerId);
      assert.equal(result.name, 'Canonical');
      assert.equal(result.customName, null);
    });

    it('throws NOT_FOUND when the performer no longer exists', async () => {
      const performerId = '88888888-8888-4888-8888-888888888888';
      const db = makeFakeDb({
        selectResults: [[{ performerId }], []], // stake ok, performer gone
      });
      await assert.rejects(
        () => caller(db).resetName({ performerId }),
        (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
      );
    });
  });

  describe('searchExternal', () => {
    it('returns [] when the upstream throws (errors are swallowed)', async () => {
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () => {
        throw new Error('network down (test stub)');
      }) as typeof globalThis.fetch;
      try {
        const db = makeFakeDb();
        const result = await caller(db).searchExternal({
          query: 'unique-test-query',
        });
        assert.deepEqual(result, []);
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    it('routes kind=theatre to Wikidata and returns QID + subtitle, tmAttractionId null', async () => {
      const origFetch = globalThis.fetch;
      const json = (body: unknown) =>
        ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
      globalThis.fetch = (async (input: string | URL) => {
        const url = String(input);
        if (url.includes('wbsearchentities')) {
          return json({
            search: [{ id: 'Q40281836', label: 'Cole Escola', description: 'American actor' }],
          });
        }
        return json({
          entities: {
            Q40281836: {
              claims: {
                P31: [{ mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
                P18: [{ mainsnak: { datavalue: { value: 'Cole.png' } } }],
              },
            },
          },
        });
      }) as typeof globalThis.fetch;
      try {
        const db = makeFakeDb();
        const result = await caller(db).searchExternal({
          query: 'Cole Escola',
          kind: 'theatre',
        });
        assert.equal(result.length, 1);
        assert.equal(result[0].wikidataQid, 'Q40281836');
        assert.equal(result[0].tmAttractionId, null);
        assert.equal(result[0].subtitle, 'American actor');
        assert.match(result[0].imageUrl ?? '', /commons\.wikimedia\.org/);
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  describe('list', () => {
    it('joins follow set onto performer rows', async () => {
      const showRows = [
        { id: 'p1', name: 'A', imageUrl: null, musicbrainzId: null, ticketmasterAttractionId: null, showCount: 2, pastShowsCount: 2, futureShowsCount: 0, lastSeen: '2024-01-01', firstSeen: '2020-01-01' },
        { id: 'p2', name: 'B', imageUrl: null, musicbrainzId: null, ticketmasterAttractionId: null, showCount: 1, pastShowsCount: 0, futureShowsCount: 1, lastSeen: '2026-08-01', firstSeen: '2026-08-01' },
      ];
      const followedRows = [
        { id: 'p2', name: 'B', imageUrl: null, musicbrainzId: null, ticketmasterAttractionId: null },
      ];
      const db = makeFakeDb({ selectResults: [showRows, followedRows, []] });
      const result = await caller(db).list();
      assert.equal(result.find((r) => r.id === 'p1')!.isFollowed, false);
      assert.equal(result.find((r) => r.id === 'p2')!.isFollowed, true);
    });

    it('includes followed-only artists with zero shows and null seen-dates', async () => {
      const showRows = [
        { id: 'p1', name: 'A', imageUrl: null, musicbrainzId: null, ticketmasterAttractionId: null, showCount: 2, pastShowsCount: 2, futureShowsCount: 0, lastSeen: '2024-01-01', firstSeen: '2020-01-01' },
      ];
      // p2 is followed but has never headlined or supported a show the user
      // logged — typical of a Spotify-imported follow.
      const followedRows = [
        { id: 'p2', name: 'B', imageUrl: null, musicbrainzId: null, ticketmasterAttractionId: 'tm-b' },
      ];
      const db = makeFakeDb({ selectResults: [showRows, followedRows, []] });
      const result = await caller(db).list();

      assert.equal(result.length, 2, 'follow-only artist should render its own row');

      const p2 = result.find((r) => r.id === 'p2');
      assert.ok(p2);
      assert.equal(p2!.isFollowed, true);
      assert.equal(p2!.showCount, 0);
      assert.equal(p2!.pastShowsCount, 0);
      assert.equal(p2!.futureShowsCount, 0);
      assert.equal(p2!.lastSeen, null);
      assert.equal(p2!.firstSeen, null);
      assert.equal(p2!.ticketmasterAttractionId, 'tm-b');
    });

    it('does not duplicate a performer that is both followed and show-derived', async () => {
      const showRows = [
        { id: 'p1', name: 'A', imageUrl: null, musicbrainzId: null, ticketmasterAttractionId: null, showCount: 2, pastShowsCount: 2, futureShowsCount: 0, lastSeen: '2024-01-01', firstSeen: '2020-01-01' },
      ];
      const followedRows = [
        { id: 'p1', name: 'A', imageUrl: null, musicbrainzId: null, ticketmasterAttractionId: null },
      ];
      const db = makeFakeDb({ selectResults: [showRows, followedRows, []] });
      const result = await caller(db).list();
      assert.equal(result.length, 1);
      assert.equal(result[0]!.isFollowed, true);
      assert.equal(result[0]!.showCount, 2);
    });
  });

  describe('count', () => {
    it('returns count from row', async () => {
      const db = makeFakeDb({ selectResults: [[{ count: 9 }]] });
      const result = await caller(db).count();
      assert.equal(result, 9);
    });

    it('returns 0 when row absent', async () => {
      const db = makeFakeDb({ selectResults: [[]] });
      const result = await caller(db).count();
      assert.equal(result, 0);
    });
  });

  describe('unfollow', () => {
    it('skips cleanup when someone else still follows', async () => {
      const db = makeFakeDb({
        selectResults: [[{ userId: 'someone-else' }]],
      });
      const before = sender.found.length;
      const result = await caller(db).unfollow({
        performerId: '77777777-7777-4777-8777-777777777777',
      });
      assert.deepEqual(result, { success: true });
      // Someone still follows, so the announcements stay and so does the slot.
      assert.equal(sender.found.length, before);
    });

    it('runs the cleanup branch with candidate announcements', async () => {
      const candidate = {
        id: 'a1',
        venueId: 'v1',
        headlinerPerformerId: 'p-removed',
        supportPerformerIds: null,
        venueLat: 40.7,
        venueLng: -74,
      };
      const db = makeFakeDb({
        selectResults: [
          [], // stillFollowed empty (last user)
          [candidate], // candidate announcements
          [{ venueId: 'v-other' }], // followedVenueRows
          [{ latitude: 34, longitude: -118, radiusMiles: 25, active: true }], // active regions
          [{ performerId: 'p-other' }], // other followed performers
        ],
      });
      const before = sender.found.length;
      const result = await caller(db).unfollow({
        performerId: '99999999-9999-4999-8999-999999999999',
      });
      assert.deepEqual(result, { success: true });
      // Last follower gone: the performer may be ingested again today.
      assert.deepEqual(sender.found.slice(before), [
        {
          queue: 'discover/ingest-performer',
          key: 'performer:99999999-9999-4999-8999-999999999999',
        },
      ]);
    });

    it('returns success when no candidate announcements', async () => {
      const db = makeFakeDb({
        selectResults: [
          [], // stillFollowed empty
          [], // candidate announcements empty
        ],
      });
      const result = await caller(db).unfollow({
        performerId: '88888888-8888-4888-8888-888888888888',
      });
      assert.deepEqual(result, { success: true });
    });
  });

  describe('userShows', () => {
    it('returns [] without hydrating when no shows match', async () => {
      const db = makeFakeDb({ selectResults: [[]] });
      const result = await caller(db).userShows({
        performerId: '66666666-6666-4666-8666-666666666666',
      });
      assert.deepEqual(result, []);
    });
  });

  describe('follow', () => {
    // Note: enqueueIngestPerformer opens a pg-boss connection — we only
    // ensure the input shape is accepted; the side-effect path is
    // covered by integration tests. Skipped here because awaiting the
    // job enqueue stalls the unit-test event loop.
  });

  describe('search', () => {
    it('runs an ilike query and returns rows', async () => {
      const db = makeFakeDb({
        selectResults: [[{ id: 'p1', name: 'matched' }]],
      });
      const result = await caller(db).search({ query: 'matched' });
      assert.equal(result.length, 1);
    });
  });

  describe('followed', () => {
    it('returns the bare performer rows the user follows', async () => {
      const db = makeFakeDb();
      // findMany on userPerformerFollows returns []
      (db as unknown as {
        query: { userPerformerFollows: { findMany: () => Promise<unknown[]> } };
      }).query = {
        userPerformerFollows: {
          findMany: async () => [
            { performer: { id: 'p1', name: 'A' } },
            { performer: { id: 'p2', name: 'B' } },
          ],
        } as never,
      };
      const result = await caller(db).followed();
      assert.equal(result.length, 2);
    });
  });

  describe('upcomingAnnouncements', () => {
    const performerRow = (over: Record<string, unknown> = {}) => ({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      name: 'Test Artist',
      ticketmasterAttractionId: null,
      ...over,
    });

    it('throws NOT_FOUND when the performer does not exist', async () => {
      const db = makeFakeDb({ selectResults: [[]] });
      await assert.rejects(
        () =>
          caller(db).upcomingAnnouncements({
            performerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          }),
        (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
      );
    });

    it('shapes stored announcements (no live fetch) when stored data exists', async () => {
      const stored = {
        announcement: {
          id: 'ann-1',
          kind: 'concert',
          headliner: 'Test Artist',
          headlinerPerformerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          support: ['Opener'],
          productionName: null,
          showDate: '2999-08-01',
          onSaleStatus: 'on_sale',
          onSaleDate: null,
          ticketUrl: null,
        },
        venue: { id: 'v-1', name: 'Big Hall', city: 'NYC', stateRegion: 'NY' },
      };
      const db = makeFakeDb({
        selectResults: [
          [performerRow()], // performer lookup
          [], // user shows featuring performer
          [], // linked announcement ids
          [stored], // stored announcements ⨝ venue
        ],
      });
      const result = await caller(db).upcomingAnnouncements({
        performerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      });
      assert.equal(result.length, 1);
      assert.equal(result[0]!.id, 'ann-1');
      assert.equal(result[0]!.ephemeral, false);
      assert.equal(result[0]!.venue.id, 'v-1');
    });

    it('drops a stored row the user already linked to one of their shows', async () => {
      const stored = {
        announcement: {
          id: 'ann-linked',
          kind: 'concert',
          headliner: 'Test Artist',
          headlinerPerformerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          support: null,
          productionName: null,
          showDate: '2999-08-01',
          onSaleStatus: 'on_sale',
          onSaleDate: null,
          ticketUrl: null,
        },
        venue: { id: 'v-1', name: 'Big Hall', city: 'NYC', stateRegion: 'NY' },
      };
      const db = makeFakeDb({
        selectResults: [
          [performerRow()],
          [],
          [{ announcementId: 'ann-linked' }], // already linked → dropped
          [stored],
        ],
      });
      const result = await caller(db).upcomingAnnouncements({
        performerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      });
      assert.deepEqual(result, []);
    });

    it('returns [] with no stored data and no Ticketmaster id (no live fetch)', async () => {
      const db = makeFakeDb({
        selectResults: [
          [performerRow({ ticketmasterAttractionId: null })],
          [],
          [],
          [], // no stored rows
        ],
      });
      const result = await caller(db).upcomingAnnouncements({
        performerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      });
      assert.deepEqual(result, []);
    });

    it('falls back to a live TM lookup when stored is empty and a TM id exists', async () => {
      // No TICKETMASTER_API_KEY in the unit env → searchEvents short-circuits
      // to an empty result, so the live branch returns [] without a real call.
      const db = makeFakeDb({
        selectResults: [
          [performerRow({ ticketmasterAttractionId: 'K8vZ-live' })],
          [],
          [],
          [], // no stored rows → live path
        ],
      });
      const result = await caller(db, 'live-fetch-user').upcomingAnnouncements({
        performerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      });
      assert.deepEqual(result, []);
    });
  });

  describe('delete', () => {
    it('detaches the performer and removes the follow', async () => {
      const db = makeFakeDb({
        selectResults: [[{ id: 's1' }, { id: 's2' }]],
      });
      const result = await caller(db).delete({
        performerId: '99999999-9999-4999-8999-999999999999',
      });
      assert.deepEqual(result, { deleted: 1 });
    });

    it('handles a user with no shows (skips the inner delete)', async () => {
      const db = makeFakeDb({
        selectResults: [[]],
      });
      const result = await caller(db).delete({
        performerId: '99999999-9999-4999-8999-999999999999',
      });
      assert.deepEqual(result, { deleted: 1 });
    });
  });
});
