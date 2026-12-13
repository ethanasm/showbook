/**
 * Unit tests for the venue-search merge + resolve helper that powers
 * the Add/Edit Show typeahead.
 *
 * `mergeVenueSuggestions` is covered as a pure function. The hook is
 * driven through a react-test-renderer harness (see useFormState.test.tsx)
 * with a fake tRPC client, for the two things it owns beyond React state:
 * the Google Places session token (one per typing session, sent with the
 * pick, then replaced) and the daily-limit state.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore — bundled type stubs are not installed for react-test-renderer; tests stay JS-typed.
import TestRenderer from 'react-test-renderer';
import {
  mergeVenueSuggestions,
  useVenueSearch,
  type UseVenueSearch,
  type VenueSearchTrpcClient,
} from '../useVenueSearch';

describe('mergeVenueSuggestions', () => {
  it('returns an empty list when both sides are empty', () => {
    assert.deepEqual(mergeVenueSuggestions([], []), []);
  });

  it('puts local venues before Google Places hits', () => {
    const merged = mergeVenueSuggestions(
      [
        {
          id: 'v1',
          name: 'Bowery Ballroom',
          city: 'New York',
          stateRegion: 'NY',
          country: 'US',
          googlePlaceId: null,
        },
      ],
      [
        {
          placeId: 'p-lyceum',
          displayName: 'Lyceum Theatre',
          formattedAddress: '149 W 45th St, New York, NY',
        },
      ],
    );

    assert.equal(merged.length, 2);
    assert.equal(merged[0]?.id, 'v1');
    assert.equal(merged[0]?.placeId, undefined);
    assert.equal(merged[1]?.id, 'place:p-lyceum');
    assert.equal(merged[1]?.placeId, 'p-lyceum');
    assert.equal(merged[1]?.name, 'Lyceum Theatre');
    assert.equal(merged[1]?.formattedAddress, '149 W 45th St, New York, NY');
  });

  it('drops Google Places hits that already map to a local venue by googlePlaceId', () => {
    // The user has already logged a show at the Lyceum — we shouldn't
    // show them the Google Places duplicate alongside their local row.
    const merged = mergeVenueSuggestions(
      [
        {
          id: 'v1',
          name: 'Lyceum Theatre',
          city: 'New York',
          stateRegion: 'NY',
          country: 'US',
          googlePlaceId: 'p-lyceum',
        },
      ],
      [
        {
          placeId: 'p-lyceum',
          displayName: 'Lyceum Theatre',
          formattedAddress: '149 W 45th St, New York, NY',
        },
        {
          placeId: 'p-other',
          displayName: 'Lyceum NYC',
          formattedAddress: '149 W 45th St, New York, NY',
        },
      ],
    );

    assert.equal(merged.length, 2);
    assert.equal(merged[0]?.id, 'v1');
    assert.equal(merged[1]?.id, 'place:p-other');
  });

  it('omits formattedAddress when Google returns an empty string', () => {
    // VenueTypeahead falls back to `city, stateRegion` when
    // formattedAddress is missing — leaving an empty string in place
    // would render a blank line under the venue name.
    const merged = mergeVenueSuggestions(
      [],
      [
        {
          placeId: 'p1',
          displayName: 'Some Venue',
          formattedAddress: '',
        },
      ],
    );
    assert.equal(merged[0]?.formattedAddress, undefined);
  });
});

// ── The hook ──────────────────────────────────────────────────

interface SearchCall {
  query: string;
  types?: string;
  sessionToken?: string;
}
interface CreateCall {
  placeId: string;
  name?: string;
  sessionToken?: string;
}

const LOCAL = {
  id: 'v1',
  name: 'Irving Plaza',
  city: 'New York',
  stateRegion: 'NY',
  country: 'US',
  googlePlaceId: null,
};
const PLACE = {
  placeId: 'p-webster',
  displayName: 'Webster Hall',
  formattedAddress: '125 E 11th St, New York, NY',
};

function limitError(resetsAt: string, limit = 'places') {
  return Object.assign(new Error('Daily limit reached.'), {
    data: { httpStatus: 429, dailyLimit: { limit, resetsAt } },
  });
}

function renderVenueSearch(
  opts: {
    now?: () => number;
    searchPlaces?: (input: SearchCall) => Promise<(typeof PLACE)[]>;
    localSearch?: () => Promise<(typeof LOCAL)[]>;
    createFromPlace?: (input: CreateCall) => Promise<unknown>;
  } = {},
) {
  const searchCalls: SearchCall[] = [];
  const createCalls: CreateCall[] = [];
  let n = 0;
  const mintToken = () => `token-${String(++n).padStart(12, '0')}`;
  const client = {
    venues: {
      search: { query: async () => (opts.localSearch ? opts.localSearch() : [LOCAL]) },
      createFromPlace: {
        mutate: async (input: CreateCall) => {
          createCalls.push(input);
          if (opts.createFromPlace) return opts.createFromPlace(input);
          return { id: 'v-new', name: input.name ?? 'x', city: 'New York', stateRegion: 'NY', country: 'US' };
        },
      },
    },
    enrichment: {
      searchPlaces: {
        query: async (input: SearchCall) => {
          searchCalls.push(input);
          return opts.searchPlaces ? opts.searchPlaces(input) : [PLACE];
        },
      },
    },
  } as unknown as VenueSearchTrpcClient;

  let latest!: UseVenueSearch;
  function Harness() {
    latest = useVenueSearch(client, { mintToken, now: opts.now });
    return null;
  }
  TestRenderer.act(() => {
    TestRenderer.create(React.createElement(Harness));
  });
  const search = async (q: string) => {
    await TestRenderer.act(async () => {
      latest.runSearch(q);
      await new Promise((resolve) => setImmediate(resolve));
    });
  };
  const pick = async (placeId: string, name?: string) => {
    let out: unknown;
    let error: unknown;
    await TestRenderer.act(async () => {
      try {
        out = await latest.resolvePlace(placeId, name);
      } catch (err) {
        error = err;
      }
    });
    return { out, error };
  };
  return { get: () => latest, searchCalls, createCalls, search, pick };
}

describe('useVenueSearch', () => {
  it('merges local venues and Places suggestions', async () => {
    const h = renderVenueSearch();
    await h.search('irv');
    assert.deepEqual(
      h.get().suggestions.map((s) => s.id),
      ['v1', 'place:p-webster'],
    );
    assert.equal(h.get().loading, false);
    assert.equal(h.get().dailyLimit, null);
    assert.equal(h.searchCalls[0]?.types, 'venue');
  });

  it('sends one session token with every search of a typing session', async () => {
    const h = renderVenueSearch();
    await h.search('we');
    await h.search('web');
    await h.search('webster');
    assert.deepEqual(
      h.searchCalls.map((c) => c.query),
      ['we', 'web', 'webster'],
    );
    const tokens = new Set(h.searchCalls.map((c) => c.sessionToken));
    assert.equal(tokens.size, 1);
    assert.match([...tokens][0] ?? '', /^[A-Za-z0-9_-]{16,64}$/);
  });

  it('sends the typing token and the picked name with createFromPlace, then rotates', async () => {
    const h = renderVenueSearch();
    await h.search('web');
    const typing = h.searchCalls[0]!.sessionToken;

    const { out } = await h.pick('p-webster', 'Webster Hall');
    assert.deepEqual(h.createCalls, [
      { placeId: 'p-webster', name: 'Webster Hall', sessionToken: typing },
    ]);
    assert.equal((out as { id: string }).id, 'v-new');

    // The next search belongs to a new session.
    await h.search('bow');
    assert.notEqual(h.searchCalls[1]!.sessionToken, typing);
    // And a second pick does not reuse the first pick's token.
    await h.pick('p-other');
    assert.equal(h.createCalls[1]!.sessionToken, h.searchCalls[1]!.sessionToken);
    assert.equal('name' in h.createCalls[1]!, false);
  });

  it('starts a new session after the box is cleared', async () => {
    const h = renderVenueSearch();
    await h.search('web');
    TestRenderer.act(() => h.get().resetSession());
    await h.search('bow');
    assert.notEqual(h.searchCalls[1]!.sessionToken, h.searchCalls[0]!.sessionToken);
  });

  it('starts a new session after an idle gap', async () => {
    let t = 0;
    const h = renderVenueSearch({ now: () => t });
    await h.search('web');
    t += 4 * 60_000;
    await h.search('webs');
    assert.notEqual(h.searchCalls[1]!.sessionToken, h.searchCalls[0]!.sessionToken);
  });

  it('reports a daily limit, keeps local venues, and stops calling Places until the reset', async () => {
    let t = Date.parse('2026-12-12T17:00:00.000Z');
    let limited = true;
    const h = renderVenueSearch({
      now: () => t,
      searchPlaces: async () => {
        if (limited) throw limitError('2026-12-13T00:00:00.000Z');
        return [PLACE];
      },
    });
    await h.search('irv');
    assert.deepEqual(h.get().dailyLimit, { limit: 'places', resetsAt: '2026-12-13T00:00:00.000Z' });
    // Venues already in Showbook still come back.
    assert.deepEqual(
      h.get().suggestions.map((s) => s.id),
      ['v1'],
    );

    // More typing keeps the notice and does not call Places again.
    await h.search('irvi');
    assert.equal(h.searchCalls.length, 1);
    assert.equal(h.get().dailyLimit?.limit, 'places');
    assert.deepEqual(
      h.get().suggestions.map((s) => s.id),
      ['v1'],
    );

    // After the reset Places is asked again and the notice clears.
    t = Date.parse('2026-12-13T00:00:01.000Z');
    limited = false;
    await h.search('irvin');
    assert.equal(h.searchCalls.length, 2);
    assert.equal(h.get().dailyLimit, null);
    assert.deepEqual(
      h.get().suggestions.map((s) => s.id),
      ['v1', 'place:p-webster'],
    );
  });

  it('pauses Places for a minute when the reset time is unreadable', async () => {
    let t = 1_000_000;
    const h = renderVenueSearch({
      now: () => t,
      searchPlaces: async () => {
        throw limitError('garbage', 'spend');
      },
    });
    await h.search('irv');
    assert.equal(h.get().dailyLimit?.limit, 'spend');
    t += 59_000;
    await h.search('irvi');
    assert.equal(h.searchCalls.length, 1);
    t += 2_000;
    await h.search('irvin');
    assert.equal(h.searchCalls.length, 2);
  });

  it('treats any other Places failure as no Places results, with no notice', async () => {
    const h = renderVenueSearch({
      searchPlaces: async () => {
        throw new Error('Places is down');
      },
      localSearch: async () => {
        throw new Error('offline');
      },
    });
    await h.search('irv');
    assert.deepEqual(h.get().suggestions, []);
    assert.equal(h.get().dailyLimit, null);
    assert.equal(h.get().loading, false);
  });

  it('only keeps the latest search when responses arrive out of order', async () => {
    const pending: Array<() => void> = [];
    const h = renderVenueSearch({
      searchPlaces: (input) =>
        new Promise((resolve) => {
          pending.push(() =>
            resolve([{ ...PLACE, placeId: `p-${input.query}`, displayName: input.query }]),
          );
        }),
      localSearch: async () => [],
    });
    await TestRenderer.act(async () => {
      h.get().runSearch('a1');
      h.get().runSearch('a2');
      await new Promise((resolve) => setImmediate(resolve));
    });
    assert.equal(h.get().loading, true);
    await TestRenderer.act(async () => {
      pending[1]!();
      await new Promise((resolve) => setImmediate(resolve));
      pending[0]!();
      await new Promise((resolve) => setImmediate(resolve));
    });
    assert.deepEqual(
      h.get().suggestions.map((s) => s.name),
      ['a2'],
    );
    assert.equal(h.get().loading, false);
  });

  it('reports a daily limit hit by the pick and rethrows it', async () => {
    const h = renderVenueSearch({
      createFromPlace: async () => {
        throw limitError('2026-12-13T00:00:00.000Z');
      },
    });
    await h.search('web');
    const { error } = await h.pick('p-webster', 'Webster Hall');
    assert.ok(error);
    assert.equal(h.get().dailyLimit?.limit, 'places');
  });

  it('rethrows any other pick failure without a notice', async () => {
    const h = renderVenueSearch({
      createFromPlace: async () => {
        throw new Error('nope');
      },
    });
    const { error } = await h.pick('p-webster');
    assert.match((error as Error).message, /nope/);
    assert.equal(h.get().dailyLimit, null);
  });
});
