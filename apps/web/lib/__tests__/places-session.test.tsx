/**
 * Google Places session tokens: one token per typing session, sent with
 * every searchPlaces request and with the details call that ends it, then
 * replaced. Covers the pure session, its React binding, and the
 * `usePlaceSearch` hook that every web search box goes through.
 */

import { describe, it, before, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, renderHook } from '@testing-library/react';
import {
  PLACES_SESSION_IDLE_MS,
  createPlacesSession,
  newPlacesSessionToken,
  usePlacesSession,
} from '../places-session';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

function counterMint() {
  let n = 0;
  return () => `token-${String(++n).padStart(12, '0')}`;
}

describe('newPlacesSessionToken', () => {
  it('mints a fresh token the API accepts', () => {
    const a = newPlacesSessionToken();
    const b = newPlacesSessionToken();
    assert.match(a, TOKEN_PATTERN);
    assert.notEqual(a, b);
  });
});

describe('createPlacesSession', () => {
  it('keeps one token across the keystrokes of a typing session', () => {
    const session = createPlacesSession({ mint: counterMint(), now: () => 0 });
    const first = session.current();
    assert.equal(session.current(), first);
    assert.equal(session.current(), first);
  });

  it('ends the session with the same token, then starts a new one', () => {
    const session = createPlacesSession({ mint: counterMint(), now: () => 0 });
    const typing = session.current();
    assert.equal(session.end(), typing);
    const next = session.current();
    assert.notEqual(next, typing);
    // The spent token is never handed out again.
    assert.notEqual(session.end(), typing);
  });

  it('mints a token for a pick made with no open session', () => {
    const session = createPlacesSession({ mint: counterMint(), now: () => 0 });
    const picked = session.end();
    assert.match(picked, /^token-/);
    assert.notEqual(session.current(), picked);
  });

  it('starts a new session after the box sat idle', () => {
    let t = 0;
    const session = createPlacesSession({ mint: counterMint(), now: () => t });
    const first = session.current();
    t += PLACES_SESSION_IDLE_MS;
    assert.equal(session.current(), first, 'exactly at the limit is still the same session');
    t += PLACES_SESSION_IDLE_MS + 1;
    assert.notEqual(session.current(), first);
  });

  it('starts a new session after a reset', () => {
    const session = createPlacesSession({ mint: counterMint(), now: () => 0 });
    const first = session.current();
    session.reset();
    assert.notEqual(session.current(), first);
  });

  it('defaults to UUID tokens and a three-minute idle window', () => {
    const session = createPlacesSession();
    assert.match(session.current(), TOKEN_PATTERN);
    assert.equal(PLACES_SESSION_IDLE_MS, 180_000);
  });
});

describe('usePlacesSession', () => {
  afterEach(() => cleanup());

  it('holds the token steady until a pick, then rotates on the next keystroke', () => {
    const { result } = renderHook(() => usePlacesSession({ mint: counterMint(), now: () => 0 }));
    const first = result.current.sessionToken;
    assert.equal(result.current.ended, false);

    act(() => result.current.touch());
    act(() => result.current.touch());
    assert.equal(result.current.sessionToken, first);

    let spent = '';
    act(() => {
      spent = result.current.end();
    });
    assert.equal(spent, first);
    assert.equal(result.current.ended, true);

    act(() => result.current.touch());
    assert.equal(result.current.ended, false);
    assert.notEqual(result.current.sessionToken, first);
  });

  it('drops the session when the box is cleared', () => {
    const { result } = renderHook(() => usePlacesSession({ mint: counterMint(), now: () => 0 }));
    const first = result.current.sessionToken;
    act(() => result.current.reset());
    assert.equal(result.current.ended, true);
    act(() => result.current.touch());
    assert.equal(result.current.ended, false);
    assert.notEqual(result.current.sessionToken, first);
  });
});

// ── usePlaceSearch ────────────────────────────────────────────

interface SearchInput {
  query: string;
  types: string;
  sessionToken: string;
}
interface SearchOptions {
  enabled: boolean;
  retry: boolean;
}

const calls: { input: SearchInput; opts: SearchOptions }[] = [];
const detailsCalls: { placeId: string; sessionToken?: string }[] = [];
let searchError: unknown = null;

mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        enrichment: {
          placeDetails: {
            fetch: async (input: { placeId: string; sessionToken?: string }) => {
              detailsCalls.push(input);
              return { name: null, city: 'New York' };
            },
          },
        },
      }),
      enrichment: {
        searchPlaces: {
          useQuery: (input: SearchInput, opts: SearchOptions) => {
            calls.push({ input, opts });
            return {
              data: undefined,
              isLoading: false,
              isError: Boolean(searchError && opts.enabled),
              error: opts.enabled ? searchError : null,
            };
          },
        },
      },
    },
  },
});

let usePlaceSearch: typeof import('../usePlaceSearch').usePlaceSearch;
before(async () => {
  ({ usePlaceSearch } = await import('../usePlaceSearch'));
});

/** Inputs of the renders in which the query was allowed to run. */
function enabledInputs(): SearchInput[] {
  return calls.filter((c) => c.opts.enabled).map((c) => c.input);
}

describe('usePlaceSearch session tokens', () => {
  beforeEach(() => {
    calls.length = 0;
    detailsCalls.length = 0;
    searchError = null;
    mock.timers.enable({ apis: ['setTimeout'] });
  });
  afterEach(() => {
    cleanup();
    mock.timers.reset();
  });

  function type(rerender: (p: { q: string }) => void, q: string) {
    rerender({ q });
    act(() => mock.timers.tick(400));
  }

  it('sends one token with every search of a typing session', () => {
    const { rerender } = renderHook(({ q }: { q: string }) => usePlaceSearch(q, { types: 'venue' }), {
      initialProps: { q: '' },
    });
    type(rerender, 'ir');
    type(rerender, 'irv');
    type(rerender, 'irving');

    const searched = enabledInputs();
    assert.deepEqual([...new Set(searched.map((i) => i.query))], ['ir', 'irv', 'irving']);
    const tokens = new Set(searched.map((i) => i.sessionToken));
    assert.equal(tokens.size, 1);
    assert.match([...tokens][0]!, TOKEN_PATTERN);
    assert.equal(searched[0]!.types, 'venue');
  });

  it('only searches settled text, so a keystroke never refires the old text', () => {
    const { rerender } = renderHook(({ q }: { q: string }) => usePlaceSearch(q), {
      initialProps: { q: '' },
    });
    type(rerender, 'bo');
    calls.length = 0;
    rerender({ q: 'bos' });
    // Mid-debounce: every render is paused.
    assert.equal(enabledInputs().length, 0);
    act(() => mock.timers.tick(400));
    assert.deepEqual([...new Set(enabledInputs().map((i) => i.query))], ['bos']);
  });

  it('sends the same token with the details call, then rotates it', async () => {
    const { result, rerender } = renderHook(({ q }: { q: string }) => usePlaceSearch(q), {
      initialProps: { q: '' },
    });
    type(rerender, 'nash');
    const typingToken = enabledInputs().at(-1)!.sessionToken;

    await act(async () => {
      await result.current.fetchPlaceDetails('place-1');
    });
    assert.deepEqual(detailsCalls, [{ placeId: 'place-1', sessionToken: typingToken }]);

    // After the pick the search is paused: the spent token is not sent again.
    calls.length = 0;
    rerender({ q: 'nash' });
    assert.equal(enabledInputs().length, 0);

    // The next keystroke opens a new session with a fresh token.
    type(rerender, 'nashv');
    const next = enabledInputs().at(-1)!;
    assert.equal(next.query, 'nashv');
    assert.notEqual(next.sessionToken, typingToken);
    assert.match(next.sessionToken, TOKEN_PATTERN);
  });

  it('hands the session token to a createFromPlace pick through endSession', () => {
    const { result, rerender } = renderHook(({ q }: { q: string }) => usePlaceSearch(q, { types: 'venue' }), {
      initialProps: { q: '' },
    });
    type(rerender, 'webster');
    const typingToken = enabledInputs().at(-1)!.sessionToken;
    let spent = '';
    act(() => {
      spent = result.current.endSession();
    });
    assert.equal(spent, typingToken);
    type(rerender, 'webster h');
    assert.notEqual(enabledInputs().at(-1)!.sessionToken, typingToken);
  });

  it('starts a new session after the box is cleared', () => {
    const { rerender } = renderHook(({ q }: { q: string }) => usePlaceSearch(q), {
      initialProps: { q: '' },
    });
    type(rerender, 'chi');
    const first = enabledInputs().at(-1)!.sessionToken;
    type(rerender, '');
    type(rerender, 'den');
    const second = enabledInputs().at(-1)!;
    assert.equal(second.query, 'den');
    assert.notEqual(second.sessionToken, first);
  });

  it('respects the caller pausing the search', () => {
    const { rerender } = renderHook(({ q }: { q: string }) => usePlaceSearch(q, { enabled: false }), {
      initialProps: { q: '' },
    });
    type(rerender, 'boston');
    assert.equal(enabledInputs().length, 0);
  });

  it('reports a daily limit and stops searching until the reset', () => {
    searchError = {
      data: { dailyLimit: { limit: 'places', resetsAt: new Date(Date.now() + 3_600_000).toISOString() } },
    };
    const { result, rerender } = renderHook(({ q }: { q: string }) => usePlaceSearch(q, { types: 'venue' }), {
      initialProps: { q: '' },
    });
    type(rerender, 'gar');
    assert.equal(result.current.dailyLimit?.limit, 'places');
    assert.equal(result.current.isSearching, false);

    // More typing keeps the notice up and sends nothing.
    calls.length = 0;
    type(rerender, 'gard');
    assert.equal(enabledInputs().length, 0);
    assert.equal(result.current.dailyLimit?.limit, 'places');
    assert.equal(result.current.isSearching, false);
  });

  it('leaves a non-limit error as a plain search error', () => {
    searchError = { data: { dailyLimit: null } };
    const { result, rerender } = renderHook(({ q }: { q: string }) => usePlaceSearch(q), {
      initialProps: { q: '' },
    });
    type(rerender, 'gar');
    assert.equal(result.current.dailyLimit, null);
    assert.equal(result.current.isSearchError, true);
  });
});
