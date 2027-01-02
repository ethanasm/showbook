import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeStats, showStatsTool } from '../tools/stats';
import {
  discoverTool,
  findEventsTool,
  predictedSetlistTool,
  songsHeardMostTool,
} from '../tools/music';
import {
  addShowTool,
  followArtistTool,
  followVenueTool,
  unfollowArtistTool,
  unfollowVenueTool,
} from '../tools/actions';
import type { ShowLikeRow } from '../shape';
import { IDS, USER_ID, ctxWith, realCaller, scriptedDb, showRow } from './_helpers';

const parse = <T extends { input: { parse: (v: unknown) => unknown } }>(tool: T, args: unknown) =>
  tool.input.parse(args) as never;

function rows(): ShowLikeRow[] {
  return [
    showRow({
      id: IDS.show1,
      date: '2025-07-04',
      pricePaid: '89.50',
      showPerformers: [
        { role: 'headliner', sortOrder: 0, characterName: null, performer: { id: IDS.phoebe, name: 'Phoebe Bridgers' } },
        { role: 'support', sortOrder: 1, characterName: null, performer: { id: IDS.boygenius, name: 'boygenius' } },
        // Same performer listed twice on one show counts once.
        { role: 'support', sortOrder: 2, characterName: null, performer: { id: IDS.boygenius, name: 'boygenius' } },
      ],
    }),
    showRow({ id: IDS.show2, date: '2024-09-12', pricePaid: '40', venue: { id: IDS.bowery, name: 'Bowery Ballroom', city: 'New York', stateRegion: 'NY', country: 'US' } }),
    showRow({
      id: IDS.show3,
      date: '2024-02-01',
      kind: 'theatre',
      pricePaid: 'n/a',
      venue: { id: 'v-x', name: 'Somewhere', city: null, stateRegion: null, country: 'US' },
      showPerformers: [{ role: 'cast', sortOrder: 0, characterName: null, performer: { id: IDS.hamilton, name: 'Cast Member' } }],
    }),
    showRow({ id: 'undated', date: null, venue: null, showPerformers: [] }),
  ] as ShowLikeRow[];
}

describe('computeStats', () => {
  it('counts per year, kind, artist, venue and city, and sums recorded prices', () => {
    const s = computeStats(rows(), 10);
    assert.equal(s.totalShows, 4);
    assert.equal(s.firstShow, '2024-02-01');
    assert.equal(s.lastShow, '2025-07-04');
    assert.deepEqual(s.byYear, [
      { year: '2024', count: 2 },
      { year: '2025', count: 1 },
      { year: 'undated', count: 1 },
    ]);
    assert.deepEqual(s.byKind, [
      { kind: 'concert', count: 3 },
      { kind: 'theatre', count: 1 },
    ]);
    assert.deepEqual(s.topArtists, [
      { id: IDS.phoebe, name: 'Phoebe Bridgers', count: 2 },
      { id: IDS.boygenius, name: 'boygenius', count: 1 },
    ]);
    assert.deepEqual(s.topVenues.map((v) => [v.name, v.count]), [
      ['Bowery Ballroom', 1],
      ['Madison Square Garden', 1],
      ['Somewhere', 1],
    ]);
    assert.deepEqual(s.topCities, [{ city: 'New York', count: 2 }]);
    assert.deepEqual(s.spend, { total: 129.5, showsWithPrice: 2, showsWithoutPrice: 2 });
  });

  it('truncates rankings to top', () => {
    assert.equal(computeStats(rows(), 1).topArtists.length, 1);
  });
});

describe('show_stats', () => {
  it('defaults to attended shows and forwards year and kind', async () => {
    const db = scriptedDb({ authUserId: USER_ID, findMany: { shows: [rows().slice(0, 2)] }, selectResults: [[]] });
    const res = (await showStatsTool.run(
      parse(showStatsTool, { year: 2025 }),
      ctxWith(realCaller(db)),
    )) as { filter: unknown; totalShows: number };
    assert.deepEqual(res.filter, { year: 2025, kind: null, state: 'past' });
    assert.equal(res.totalShows, 2);
  });

  it('leaves out a missed show, and keeps what it cost', async () => {
    const [seen, missed] = rows();
    const caller = { shows: { list: async () => [seen, { ...missed, state: 'past', attendance: 'missed', pricePaid: '40.00' }] } };
    for (const state of ['past', 'all']) {
      const res = (await showStatsTool.run(parse(showStatsTool, { state }), ctxWith(caller))) as { totalShows: number; spend: { total: number } };
      assert.deepEqual([res.totalShows, res.spend.total], [1, 129.5]);
    }
  });

  it('passes no state filter for state "all"', async () => {
    let seen: unknown;
    const caller = { shows: { list: async (input: unknown) => ((seen = input), []) } };
    await showStatsTool.run(parse(showStatsTool, { state: 'all', kind: 'comedy' }), ctxWith(caller));
    assert.deepEqual(seen, { year: undefined, kind: 'comedy', state: undefined });
  });
});

describe('songs_heard_most', () => {
  it('reads the setlist appearance aggregate', async () => {
    const db = scriptedDb({
      authUserId: USER_ID,
      selectResults: [
        [{ songId: 's1', performerId: IDS.phoebe, timesHeard: 3, firstHeard: '2023-01-01', lastHeard: '2025-07-04', title: 'Kyoto', performerName: 'Phoebe Bridgers' }],
      ],
    });
    const res = (await songsHeardMostTool.run(
      parse(songsHeardMostTool, { artistId: IDS.phoebe }),
      ctxWith(realCaller(db)),
    )) as { songs: unknown[] };
    assert.deepEqual(res.songs, [
      { title: 'Kyoto', artist: 'Phoebe Bridgers', artistId: IDS.phoebe, timesHeard: 3, firstHeard: '2023-01-01', lastHeard: '2025-07-04' },
    ]);
  });

  it('scopes to all artists by default', async () => {
    let seen: unknown;
    const caller = { setlistIntel: { songsHeardMost: async (i: unknown) => ((seen = i), []) } };
    await songsHeardMostTool.run(parse(songsHeardMostTool, {}), ctxWith(caller));
    assert.deepEqual(seen, { scope: 'all', limit: 25 });
  });
});

describe('predicted_setlist and find_events', () => {
  it('pass through to their procedures', async () => {
    const caller = {
      setlistIntel: { predictedSetlist: async ({ showId }: { showId: string }) => ({ kind: 'cold', showId }) },
      search: { futureShows: async () => [{ tmEventId: 'tm1', title: 'Phoebe Bridgers' }] },
    };
    assert.deepEqual(await predictedSetlistTool.run({ showId: IDS.show1 }, ctxWith(caller)), {
      kind: 'cold',
      showId: IDS.show1,
    });
    assert.deepEqual(await findEventsTool.run({ query: 'phoebe' }, ctxWith(caller)), {
      events: [{ tmEventId: 'tm1', title: 'Phoebe Bridgers' }],
    });
  });
});

const announcement = {
  id: 'a1',
  kind: 'concert',
  headliner: 'Phoebe Bridgers',
  headlinerPerformerId: IDS.phoebe,
  support: null,
  productionName: null,
  showDate: '2027-01-10',
  runEndDate: null,
  onSaleStatus: 'on_sale',
  onSaleDate: new Date('2026-11-01T15:00:00Z'),
  ticketUrl: 'https://tm.example/e1',
  venue: { id: IDS.msg, name: 'Madison Square Garden', city: 'New York', stateRegion: 'NY', country: 'US' },
};

describe('discover', () => {
  it('pages the followed-venue feed', async () => {
    let seen: unknown;
    const caller = {
      discover: {
        followedFeed: async (i: unknown) => ((seen = i), { items: [announcement], nextCursor: 'c2' }),
      },
    };
    const res = (await discoverTool.run(
      parse(discoverTool, { feed: 'followed_venues', limit: 5, cursor: 'c1' }),
      ctxWith(caller),
    )) as { items: Record<string, unknown>[]; nextCursor: string };
    assert.deepEqual(seen, { limit: 5, cursor: 'c1' });
    assert.equal(res.nextCursor, 'c2');
    assert.deepEqual(res.items[0], {
      announcementId: 'a1',
      kind: 'concert',
      title: 'Phoebe Bridgers',
      headliner: 'Phoebe Bridgers',
      headlinerId: IDS.phoebe,
      support: [],
      date: '2027-01-10',
      runEndDate: null,
      venue: announcement.venue,
      onSaleStatus: 'on_sale',
      onSaleDate: '2026-11-01T15:00:00.000Z',
      ticketUrl: 'https://tm.example/e1',
    });
  });

  it('uses the followed-artist feed and reports no next page', async () => {
    const caller = {
      discover: {
        followedArtistsFeed: async () => ({
          items: [{ ...announcement, productionName: 'Tour Film', onSaleDate: null }],
          nextCursor: undefined,
        }),
      },
    };
    const res = (await discoverTool.run(
      parse(discoverTool, { feed: 'followed_artists' }),
      ctxWith(caller),
    )) as { items: { title: string; onSaleDate: unknown }[]; nextCursor: unknown };
    assert.equal(res.nextCursor, null);
    assert.equal(res.items[0]!.title, 'Tour Film');
    assert.equal(res.items[0]!.onSaleDate, null);
  });

  it('labels near-me results with their region and explains a missing region', async () => {
    const withRegions = {
      discover: {
        nearbyFeed: async () => ({
          hasRegions: true,
          nextCursors: {},
          items: [
            { ...announcement, onSaleDate: '2026-11-01', regionCityName: 'New York' },
            { ...announcement, id: 'a2' },
          ],
        }),
      },
    };
    const res = (await discoverTool.run(
      parse(discoverTool, { feed: 'near_me', limit: 1 }),
      ctxWith(withRegions),
    )) as { items: Record<string, unknown>[] };
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0]!.nearRegion, 'New York');
    assert.equal(res.items[0]!.onSaleDate, '2026-11-01');

    const none = { discover: { nearbyFeed: async () => ({ hasRegions: false, items: [], nextCursors: {} }) } };
    const empty = (await discoverTool.run(parse(discoverTool, { feed: 'near_me' }), ctxWith(none))) as {
      items: unknown[];
      note: string;
    };
    assert.deepEqual(empty.items, []);
    assert.match(empty.note, /home regions/);
  });
});

describe('add_show', () => {
  it('maps tool args onto shows.create, including hasTickets and support order', async () => {
    let payload: Record<string, unknown> | undefined;
    const caller = {
      shows: {
        create: async (p: Record<string, unknown>) => {
          payload = p;
          return showRow({ id: IDS.show1, date: '2027-02-07', state: 'ticketed' });
        },
      },
    };
    const res = (await addShowTool.run(
      parse(addShowTool, {
        kind: 'concert',
        headliner: 'Wolf Parade',
        headlinerTmAttractionId: 'K8v',
        support: [{ name: 'Opener One' }, { name: 'Opener Two', tmAttractionId: 'K9' }],
        venue: { name: 'Castro Theatre', city: 'San Francisco', stateRegion: 'CA' },
        date: '2027-02-07',
        hasTickets: true,
      }),
      ctxWith(caller),
    )) as { added: boolean; show: { state: string } };
    assert.equal(res.added, true);
    assert.equal(res.show.state, 'ticketed');
    assert.deepEqual(payload!.headliner, { name: 'Wolf Parade', tmAttractionId: 'K8v' });
    assert.equal(payload!.hasTickets, true);
    assert.equal(payload!.ticketCount, 1);
    assert.deepEqual(payload!.sourceRefs, { mcp: true });
    assert.deepEqual(payload!.performers, [
      { name: 'Opener One', tmAttractionId: undefined, role: 'support', sortOrder: 1 },
      { name: 'Opener Two', tmAttractionId: 'K9', role: 'support', sortOrder: 2 },
    ]);
  });

  it('reports a save whose reload came back empty', async () => {
    const caller = { shows: { create: async () => undefined } };
    const res = (await addShowTool.run(
      parse(addShowTool, {
        kind: 'theatre',
        headliner: 'Hamilton',
        venue: { name: 'Richard Rodgers Theatre', city: 'New York' },
        date: '2023-02-01',
        ticketCount: 2,
      }),
      ctxWith(caller),
    )) as { added: boolean };
    assert.equal(res.added, false);
  });

  it('rejects a malformed price', () => {
    assert.throws(() =>
      addShowTool.input.parse({
        kind: 'concert',
        headliner: 'X',
        venue: { name: 'V', city: 'C' },
        date: '2027-01-01',
        pricePaid: '$40',
      }),
    );
  });
});

describe('follow tools', () => {
  it('call the follow and unfollow procedures', async () => {
    const calls: string[] = [];
    const caller = {
      performers: {
        follow: async ({ performerId }: { performerId: string }) => void calls.push(`follow:${performerId}`),
        unfollow: async ({ performerId }: { performerId: string }) => void calls.push(`unfollow:${performerId}`),
      },
      venues: {
        follow: async ({ venueId }: { venueId: string }) => void calls.push(`followVenue:${venueId}`),
        unfollow: async ({ venueId }: { venueId: string }) => void calls.push(`unfollowVenue:${venueId}`),
      },
    };
    const ctx = ctxWith(caller);
    assert.deepEqual(await followArtistTool.run({ artistId: IDS.phoebe }, ctx), { following: true, artistId: IDS.phoebe });
    assert.deepEqual(await unfollowArtistTool.run({ artistId: IDS.phoebe }, ctx), { following: false, artistId: IDS.phoebe });
    assert.deepEqual(await followVenueTool.run({ venueId: IDS.msg }, ctx), { following: true, venueId: IDS.msg });
    assert.deepEqual(await unfollowVenueTool.run({ venueId: IDS.msg }, ctx), { following: false, venueId: IDS.msg });
    assert.deepEqual(calls, [
      `follow:${IDS.phoebe}`,
      `unfollow:${IDS.phoebe}`,
      `followVenue:${IDS.msg}`,
      `unfollowVenue:${IDS.msg}`,
    ]);
  });

  it('surfaces the follow cap from the real router', async () => {
    // performers.follow reads the current follows, then enforces the cap.
    const many = Array.from({ length: 1000 }, (_, i) => ({ performerId: `p-${i}` }));
    const db = scriptedDb({ authUserId: USER_ID, selectResults: [many] });
    await assert.rejects(
      followArtistTool.run({ artistId: IDS.phoebe }, ctxWith(realCaller(db))),
      (err: { code?: string }) => err.code === 'BAD_REQUEST',
    );
  });
});
