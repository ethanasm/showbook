/**
 * Unit tests for the search.global tRPC procedure: word-by-word matching
 * across a show's fields, the real totals behind "See all", per-user venue
 * names, ordering, and the headliner-vs-production title.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { searchRouter } from '../routers/search';
import { makeFakeDb, fakeCtx, type FakeDb } from './_fake-db';

interface ShowSeed {
  id: string;
  date?: string | null;
  kind?: string;
  state?: string;
  productionName?: string | null;
  tourName?: string | null;
  venue?: { id: string; name: string; city: string | null };
  performers?: string[];
}

const FILLMORE = { id: 'v-fillmore', name: 'The Fillmore', city: 'San Francisco' };
const GREEK = { id: 'v-greek', name: 'Greek Theatre', city: 'Berkeley' };

function row(s: ShowSeed) {
  return {
    id: s.id,
    date: s.date === undefined ? '2024-05-01' : s.date,
    kind: s.kind ?? 'concert',
    state: s.state ?? 'past',
    productionName: s.productionName ?? null,
    tourName: s.tourName ?? null,
    venue: s.venue ?? FILLMORE,
    showPerformers: (s.performers ?? []).map((name, i) => ({
      role: i === 0 ? 'headliner' : 'support',
      sortOrder: i,
      performer: { id: `p-${name}`, name, imageUrl: null },
    })),
  };
}

/** `follows`: followed venues. `aliases`: the user's own venue names. */
function caller(
  seeds: ShowSeed[],
  opts: {
    follows?: { id: string; name: string; city: string | null }[];
    aliases?: { venueId: string; customName: string }[];
  } = {},
) {
  const db: FakeDb = {
    ...makeFakeDb({ selectResults: [opts.follows ?? [], opts.aliases ?? []] }),
    query: { shows: { findMany: async () => seeds.map(row) } },
  };
  return searchRouter.createCaller(fakeCtx(db, 'test-user') as never);
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('searchRouter.global (unit)', () => {
  it('rejects empty query', async () => {
    await assert.rejects(() => caller([]).global({ query: '' }));
  });

  it('returns empty buckets when nothing matches', async () => {
    const result = await caller([{ id: 's1', performers: ['Lorde'] }]).global({ query: 'nothing' });
    assert.deepEqual(result, {
      shows: [],
      performers: [],
      venues: [],
      totals: { shows: 0, performers: 0, venues: 0 },
    });
  });

  it('matches every word across artist, venue, city and year', async () => {
    const shows: ShowSeed[] = [
      { id: 'greek-23', date: '2023-08-01', venue: GREEK, performers: ['Phoebe Bridgers'] },
      { id: 'greek-22', date: '2022-08-01', venue: GREEK, performers: ['Phoebe Bridgers'] },
      { id: 'fillmore-23', date: '2023-02-01', performers: ['Phoebe Bridgers'] },
    ];
    const find = async (query: string) => ids((await caller(shows).global({ query })).shows);
    assert.deepEqual(await find('phoebe greek'), ['greek-23', 'greek-22']);
    assert.deepEqual(await find('2023 phoebe'), ['greek-23', 'fillmore-23']);
    assert.deepEqual(await find('phoebe berkeley 2022'), ['greek-22']);
    assert.deepEqual(await find('phoebe greek 2021'), []);
  });

  it('ignores accents and case, and matches support acts and tours', async () => {
    const shows: ShowSeed[] = [
      { id: 's1', performers: ['Michaël Brun', 'Opener'], tourName: 'Lokal Tour' },
    ];
    for (const query of ['michael', 'OPENER', 'lokal']) {
      assert.deepEqual(ids((await caller(shows).global({ query })).shows), ['s1'], query);
    }
  });

  it('lists eight with the real total, and all of a group when expanded', async () => {
    const shows = Array.from({ length: 11 }, (_, i) => ({
      id: `s${i}`,
      date: `20${10 + i}-01-01`,
      performers: ['Spoon'],
    }));
    const first = await caller(shows).global({ query: 'spoon' });
    assert.equal(first.shows.length, 8);
    assert.equal(first.shows[0].id, 's10');
    assert.deepEqual(first.totals, { shows: 11, performers: 1, venues: 0 });
    assert.equal(first.performers[0].showCount, 11);

    const all = await caller(shows).global({ query: 'spoon', expand: ['shows'] });
    assert.equal(all.shows.length, 11);
    assert.equal(all.totals.shows, 11);
  });

  it('counts a performer billed twice on one show once', async () => {
    const result = await caller([{ id: 's1', performers: ['Moses Sumney', 'Moses Sumney'] }]).global({
      query: 'moses',
    });
    assert.equal(result.performers[0].showCount, 1);
  });

  it('finds followed venues with no shows, and by the name the user gave them', async () => {
    const result = await caller([{ id: 's1', performers: ['A'] }], {
      follows: [GREEK],
      aliases: [{ venueId: FILLMORE.id, customName: 'The Fill' }],
    }).global({ query: 'berkeley' });
    assert.deepEqual(result.venues, [{ ...GREEK, showCount: 0 }]);

    const renamed = await caller([{ id: 's1', performers: ['A'] }], {
      aliases: [{ venueId: FILLMORE.id, customName: 'Upstairs' }],
    }).global({ query: 'upstairs' });
    assert.deepEqual(renamed.venues, [{ ...FILLMORE, name: 'Upstairs', showCount: 1 }]);
    assert.equal(renamed.shows[0].venueName, 'Upstairs');
  });

  it('falls back to "Untitled" when there is no production name or headliner', async () => {
    const result = await caller([{ id: 's1' }]).global({ query: 'fillmore' });
    assert.equal(result.shows[0].title, 'Untitled');
  });

  it('uses production name for theatre shows when present', async () => {
    const result = await caller([
      { id: 's1', kind: 'theatre', productionName: 'Hamlet', performers: ['Cast Member'] },
    ]).global({ query: 'hamlet' });
    assert.equal(result.shows[0].title, 'Hamlet');
  });

  it('sorts dateless shows ahead of dated ones', async () => {
    const result = await caller([
      { id: 's-old', date: '2020-05-01', performers: ['A'] },
      { id: 's-dated', performers: ['A'] },
      { id: 's-dateless', date: null, state: 'watching', performers: ['A'] },
    ]).global({ query: 'A' });
    assert.deepEqual(ids(result.shows), ['s-dateless', 's-dated', 's-old']);
  });
});
