import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getArtistTool,
  getShowTool,
  getVenueTool,
  listArtistsTool,
  listShowsTool,
  listVenuesTool,
  profileTool,
  searchTool,
} from '../tools/library';
import { NOTES_SNIPPET_CHARS, compactShow } from '../shape';
import { IDS, NOW, USER_ID, ctxWith, realCaller, scriptedDb, showRow } from './_helpers';

const parse = <T extends { input: { parse: (v: unknown) => unknown } }>(tool: T, args: unknown) =>
  tool.input.parse(args) as never;

/** Three shows: two Phoebe concerts (one with Boygenius support) and Hamilton. */
function library() {
  return [
    showRow({
      id: IDS.show1,
      date: '2025-07-04',
      notes: 'Rainy night, went with Sam. Encore was Kyoto.',
      pricePaid: '89.50',
      showPerformers: [
        { role: 'headliner', sortOrder: 0, characterName: null, performer: { id: IDS.phoebe, name: 'Phoebe Bridgers' } },
        { role: 'support', sortOrder: 1, characterName: null, performer: { id: IDS.boygenius, name: 'boygenius' } },
      ],
    }),
    showRow({
      id: IDS.show2,
      date: '2024-09-12',
      venue: { id: IDS.bowery, name: 'Bowery Ballroom', city: 'New York', stateRegion: 'NY', country: 'US' },
      setlists: { [IDS.phoebe]: { sections: [{ kind: 'set', songs: [{ title: 'Motion Sickness' }] }] } },
    }),
    showRow({
      id: IDS.show3,
      date: '2023-02-01',
      kind: 'theatre',
      productionName: 'Hamilton',
      venue: { id: 'v-rodgers', name: 'Richard Rodgers Theatre', city: 'New York', stateRegion: 'NY', country: 'US' },
      showPerformers: [
        { role: 'cast', sortOrder: 0, characterName: 'Hamilton', performer: { id: IDS.hamilton, name: 'Miguel Cervantes' } },
      ],
    }),
  ];
}

function listCaller(rows = library()) {
  // shows.list: auth lookup, findMany, then the venue-name override select.
  const db = scriptedDb({
    authUserId: USER_ID,
    findMany: { shows: [rows] },
    selectResults: [[{ venueId: IDS.bowery, customName: 'The Bowery' }]],
  });
  return realCaller(db);
}

describe('compactShow', () => {
  it('names the headliner, support and cast and truncates long notes', () => {
    const [row] = library();
    const long = showRow({ id: IDS.show1, notes: 'x'.repeat(NOTES_SNIPPET_CHARS + 50) });
    const compact = compactShow(long);
    assert.equal(compact.notes!.length, NOTES_SNIPPET_CHARS + 1);
    assert.ok(compact.notes!.endsWith('…'));
    assert.equal(compactShow(long, { fullNotes: true }).notes!.length, NOTES_SNIPPET_CHARS + 50);

    const c = compactShow(row!);
    assert.equal(c.title, 'Phoebe Bridgers');
    assert.equal(c.headlinerId, IDS.phoebe);
    assert.deepEqual(c.support, ['boygenius']);
    assert.equal(c.hasSetlist, false);
  });

  it('uses the production name for theatre and lists cast with characters', () => {
    const c = compactShow(library()[2]!);
    assert.equal(c.title, 'Hamilton');
    assert.equal(c.headlinerId, null);
    assert.deepEqual(c.cast, ['Miguel Cervantes (Hamilton)']);
  });

  it('treats a legacy text[] setlist as a setlist and blank notes as none', () => {
    const c = compactShow(showRow({ id: IDS.show1, setlist: ['Kyoto'], notes: '   ', venue: null }));
    assert.equal(c.hasSetlist, true);
    assert.equal(c.notes, null);
    assert.equal(c.venue, null);
  });
});

describe('list_shows', () => {
  it('returns every show newest first with venue-name overrides applied', async () => {
    const res = (await listShowsTool.run(parse(listShowsTool, {}), ctxWith(listCaller()))) as {
      total: number;
      shows: { id: string; venue: { name: string } }[];
    };
    assert.equal(res.total, 3);
    assert.deepEqual(res.shows.map((s) => s.id), [IDS.show1, IDS.show2, IDS.show3]);
    assert.equal(res.shows[1]!.venue.name, 'The Bowery');
  });

  it('matches text against notes, case-insensitively', async () => {
    const res = (await listShowsTool.run(
      parse(listShowsTool, { text: 'RAINY' }),
      ctxWith(listCaller()),
    )) as { shows: { id: string }[] };
    assert.deepEqual(res.shows.map((s) => s.id), [IDS.show1]);
  });

  it('says where a show on another stage plays, and finds it by that name', async () => {
    const place = { name: 'Creativity Theater', address: '221 4th Street' };
    const caller = { shows: { list: async () => library().map((row, i) => (i === 2 ? { ...row, place } : row)) } };
    const res = (await listShowsTool.run(parse(listShowsTool, { text: 'creativity' }), ctxWith(caller))) as {
      shows: { id: string; playsAt?: unknown; venue: { name: string } }[];
    };
    assert.deepEqual(res.shows.map((s) => [s.id, s.playsAt, s.venue.name]), [[IDS.show3, place, 'Richard Rodgers Theatre']]);
    assert.ok(!('playsAt' in compactShow(library()[0]!)));
  });

  it('matches text against support act names', async () => {
    const res = (await listShowsTool.run(
      parse(listShowsTool, { text: 'boygen' }),
      ctxWith(listCaller()),
    )) as { shows: { id: string }[] };
    assert.deepEqual(res.shows.map((s) => s.id), [IDS.show1]);
  });

  it('filters by artist, venue, city and date range, oldest first', async () => {
    const ctx = () => ctxWith(listCaller());
    const byArtist = (await listShowsTool.run(
      parse(listShowsTool, { artistId: IDS.phoebe, order: 'asc' }),
      ctx(),
    )) as { shows: { id: string }[] };
    assert.deepEqual(byArtist.shows.map((s) => s.id), [IDS.show2, IDS.show1]);

    const byVenue = (await listShowsTool.run(parse(listShowsTool, { venueId: IDS.bowery }), ctx())) as {
      shows: { id: string }[];
    };
    assert.deepEqual(byVenue.shows.map((s) => s.id), [IDS.show2]);

    const byCity = (await listShowsTool.run(parse(listShowsTool, { city: 'tokyo' }), ctx())) as {
      total: number;
    };
    assert.equal(byCity.total, 0);

    const byRange = (await listShowsTool.run(
      parse(listShowsTool, { dateFrom: '2024-01-01', dateTo: '2024-12-31' }),
      ctx(),
    )) as { shows: { id: string }[] };
    assert.deepEqual(byRange.shows.map((s) => s.id), [IDS.show2]);

    const undated = (await listShowsTool.run(
      parse(listShowsTool, { dateFrom: '2000-01-01' }),
      ctxWith(listCaller([showRow({ id: IDS.show1, date: null })])),
    )) as { total: number };
    assert.equal(undated.total, 0);
  });

  it('caps the page at limit but reports the full total', async () => {
    const res = (await listShowsTool.run(parse(listShowsTool, { limit: 1 }), ctxWith(listCaller()))) as {
      total: number;
      returned: number;
    };
    assert.equal(res.total, 3);
    assert.equal(res.returned, 1);
  });

  it('rejects a malformed date before calling the API', () => {
    assert.throws(() => listShowsTool.input.parse({ dateFrom: '7/4/2025' }));
  });
});

describe('get_show', () => {
  it('returns full notes and the setlist map', async () => {
    const [first, second] = library();
    const db = scriptedDb({
      authUserId: USER_ID,
      findFirst: { shows: [{ ...second, notes: first!.notes }] },
      selectResults: [[], [], [], [], []],
    });
    const res = (await getShowTool.run({ showId: IDS.show2 }, ctxWith(realCaller(db)))) as {
      notes: string;
      setlists: Record<string, unknown>;
      legacySetlist: unknown;
      ticketUrl: unknown;
    };
    assert.equal(res.notes, first!.notes);
    assert.ok(res.setlists[IDS.phoebe]);
    assert.equal(res.legacySetlist, null);
    assert.equal(res.ticketUrl, null);
  });

  it('passes a legacy setlist through', async () => {
    const db = scriptedDb({
      authUserId: USER_ID,
      findFirst: { shows: [showRow({ id: IDS.show1, setlist: ['Kyoto'], ticketUrl: 'https://tm.example/1' })] },
      selectResults: [[], [], [], [], []],
    });
    const res = (await getShowTool.run({ showId: IDS.show1 }, ctxWith(realCaller(db)))) as {
      legacySetlist: string[];
      ticketUrl: string;
    };
    assert.deepEqual(res.legacySetlist, ['Kyoto']);
    assert.equal(res.ticketUrl, 'https://tm.example/1');
  });

  it("surfaces NOT_FOUND for another user's show", async () => {
    const db = scriptedDb({ authUserId: USER_ID });
    await assert.rejects(
      getShowTool.run({ showId: IDS.show1 }, ctxWith(realCaller(db))),
      (err: { code?: string }) => err.code === 'NOT_FOUND',
    );
  });
});

describe('list_artists', () => {
  it('merges followed artists and ranks by show count', async () => {
    const db = scriptedDb({
      authUserId: USER_ID,
      selectResults: [
        [
          { id: IDS.boygenius, name: 'boygenius', showCount: 1, pastShowsCount: 1, futureShowsCount: 0, lastSeen: '2025-07-04', firstSeen: '2025-07-04' },
          { id: IDS.phoebe, name: 'Phoebe Bridgers', showCount: 2, pastShowsCount: 2, futureShowsCount: 0, lastSeen: '2025-07-04', firstSeen: '2024-09-12' },
        ],
        [{ id: IDS.hamilton, name: 'Followed Only' }, { id: IDS.phoebe, name: 'Phoebe Bridgers' }],
        [], // no per-user performer-name aliases
      ],
    });
    const res = (await listArtistsTool.run(
      parse(listArtistsTool, {}),
      ctxWith(realCaller(db)),
    )) as { total: number; artists: { name: string; isFollowed: boolean; showCount: number }[] };
    assert.equal(res.total, 3);
    assert.deepEqual(
      res.artists.map((a) => [a.name, a.showCount, a.isFollowed]),
      [
        ['Phoebe Bridgers', 2, true],
        ['boygenius', 1, false],
        ['Followed Only', 0, true],
      ],
    );
  });

  it('can return followed artists only', async () => {
    const db = scriptedDb({
      authUserId: USER_ID,
      selectResults: [
        [{ id: IDS.boygenius, name: 'boygenius', showCount: 1, pastShowsCount: 1, futureShowsCount: 0, lastSeen: null, firstSeen: null }],
        [{ id: IDS.phoebe, name: 'Phoebe Bridgers' }],
        [], // no per-user performer-name aliases
      ],
    });
    const res = (await listArtistsTool.run(
      parse(listArtistsTool, { followedOnly: true, limit: 5 }),
      ctxWith(realCaller(db)),
    )) as { artists: { name: string }[] };
    assert.deepEqual(res.artists.map((a) => a.name), ['Phoebe Bridgers']);
  });
});

describe('list_venues', () => {
  it('ranks venues by total shows and applies follow state and aliases', async () => {
    const db = scriptedDb({
      authUserId: USER_ID,
      selectResults: [
        [
          { id: IDS.bowery, name: 'Bowery Ballroom', city: 'New York', stateRegion: 'NY', country: 'US', pastShowsCount: 1, futureShowsCount: 0 },
          { id: IDS.msg, name: 'Madison Square Garden', city: 'New York', stateRegion: 'NY', country: 'US', pastShowsCount: 3, futureShowsCount: 1 },
        ],
        [{ venueId: IDS.bowery }],
        [{ venueId: IDS.msg, customName: 'The Garden' }],
      ],
    });
    const res = (await listVenuesTool.run(parse(listVenuesTool, {}), ctxWith(realCaller(db)))) as {
      venues: { name: string; isFollowed: boolean }[];
    };
    assert.deepEqual(
      res.venues.map((v) => [v.name, v.isFollowed]),
      [
        ['The Garden', false],
        ['Bowery Ballroom', true],
      ],
    );

    const followed = scriptedDb({
      authUserId: USER_ID,
      selectResults: [
        [{ id: IDS.bowery, name: 'Bowery Ballroom', city: 'New York', stateRegion: null, country: 'US', pastShowsCount: 1, futureShowsCount: 0 }],
        [],
        [],
      ],
    });
    const only = (await listVenuesTool.run(
      parse(listVenuesTool, { followedOnly: true }),
      ctxWith(realCaller(followed)),
    )) as { total: number };
    assert.equal(only.total, 0);
  });
});

describe('profile, search, get_artist, get_venue (stubbed caller)', () => {
  it('profile combines preferences, counts and today', async () => {
    const caller = {
      preferences: {
        get: async () => ({
          preferences: {},
          regions: [{ cityName: 'New York', radiusMiles: 25, active: true }],
        }),
      },
      shows: { countsByMode: async () => ({ logbook: 41, upcoming: 3 }) },
      performers: { count: async () => 87 },
      venues: { count: async () => 30 },
    };
    const res = await profileTool.run({}, ctxWith(caller));
    assert.deepEqual(res, {
      today: NOW.toISOString().slice(0, 10),
      regions: [{ city: 'New York', radiusMiles: 25, active: true }],
      shows: { logbook: 41, upcoming: 3 },
      artistCount: 87,
      venueCount: 30,
    });
  });

  it('search forwards the query to search.global', async () => {
    let seen: unknown;
    const caller = {
      search: {
        global: async (input: unknown) => {
          seen = input;
          return { shows: [], performers: [], venues: [] };
        },
      },
    };
    const res = await searchTool.run({ query: 'phoebe' }, ctxWith(caller));
    assert.deepEqual(seen, { query: 'phoebe' });
    assert.deepEqual(res, { shows: [], performers: [], venues: [] });
  });

  it('get_artist pairs the artist summary with compact shows', async () => {
    const caller = {
      performers: {
        detail: async () => ({
          id: IDS.phoebe,
          name: 'Phoebe Bridgers',
          imageUrl: 'https://img',
          isFollowed: true,
          showCount: 2,
          firstSeen: '2024-09-12',
          lastSeen: '2025-07-04',
        }),
        userShows: async () => library().slice(0, 2),
      },
    };
    const res = (await getArtistTool.run({ artistId: IDS.phoebe }, ctxWith(caller))) as {
      artist: Record<string, unknown>;
      shows: { id: string }[];
    };
    assert.equal(res.artist.imageUrl, undefined);
    assert.equal(res.artist.showCount, 2);
    assert.deepEqual(res.shows.map((s) => s.id), [IDS.show1, IDS.show2]);
  });

  it('get_venue attaches the venue to each show row', async () => {
    const caller = {
      venues: {
        detail: async () => ({
          id: IDS.bowery,
          name: 'The Bowery',
          city: 'New York',
          stateRegion: 'NY',
          country: 'US',
          isFollowed: false,
          userShowCount: 1,
          upcomingCount: 4,
        }),
        userShows: async () => [{ ...library()[1]!, venue: undefined }],
      },
    };
    const res = (await getVenueTool.run({ venueId: IDS.bowery }, ctxWith(caller))) as {
      venue: { name: string; upcomingAnnouncements: number };
      shows: { venue: { name: string } }[];
    };
    assert.equal(res.venue.upcomingAnnouncements, 4);
    assert.equal(res.shows[0]!.venue.name, 'The Bowery');
  });
});
