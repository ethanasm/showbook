/**
 * `usePlacesTypeahead`: the text / debounce / session-token / daily-limit
 * state behind the region city pickers. Driven through a
 * react-test-renderer harness (see useFormState.test.tsx) with mocked
 * timers standing in for the debounce.
 */

import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore — bundled type stubs are not installed for react-test-renderer; tests stay JS-typed.
import TestRenderer from 'react-test-renderer';

import { usePlacesTypeahead, type PlacesTypeahead } from '../usePlacesTypeahead';

function counterMint() {
  let n = 0;
  return () => `token-${String(++n).padStart(12, '0')}`;
}

function renderHarness(opts: { now?: () => number; debounceMs?: number } = {}) {
  const mint = counterMint();
  let latest!: PlacesTypeahead;
  /** Every (query, token) pair the searchPlaces query would have run with. */
  const searched: { query: string; sessionToken: string }[] = [];
  function Harness() {
    latest = usePlacesTypeahead({ mint, ...opts });
    if (latest.canSearch) {
      const last = searched.at(-1);
      if (last?.query !== latest.debouncedQuery || last.sessionToken !== latest.sessionToken) {
        searched.push({ query: latest.debouncedQuery, sessionToken: latest.sessionToken });
      }
    }
    return null;
  }
  let renderer!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    renderer = TestRenderer.create(React.createElement(Harness));
  });
  const type = (value: string) => {
    TestRenderer.act(() => latest.onChangeText(value));
    TestRenderer.act(() => mock.timers.tick(opts.debounceMs ?? 300));
  };
  return { get: () => latest, searched, type, act: TestRenderer.act, renderer };
}

const limitError = (resetsAt: string) => ({ data: { dailyLimit: { limit: 'places', resetsAt } } });

describe('usePlacesTypeahead', () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout'] });
  });
  afterEach(() => {
    mock.timers.reset();
  });

  it('starts empty and not searching', () => {
    const h = renderHarness();
    assert.equal(h.get().text, '');
    assert.equal(h.get().debouncedQuery, '');
    assert.equal(h.get().canSearch, false);
    assert.equal(h.get().dailyLimit, null);
  });

  it('sends one token with every search of a typing session', () => {
    const h = renderHarness();
    h.type('na');
    h.type('nas');
    h.type('nashville');
    assert.deepEqual(
      h.searched.map((s) => s.query),
      ['na', 'nas', 'nashville'],
    );
    assert.equal(new Set(h.searched.map((s) => s.sessionToken)).size, 1);
  });

  it('waits for the debounce before searching', () => {
    const h = renderHarness();
    h.act(() => h.get().onChangeText('bo'));
    assert.equal(h.get().text, 'bo');
    assert.equal(h.get().canSearch, false);
    h.act(() => mock.timers.tick(299));
    assert.equal(h.get().canSearch, false);
    h.act(() => mock.timers.tick(1));
    assert.equal(h.get().canSearch, true);
    assert.equal(h.get().debouncedQuery, 'bo');

    // The next keystroke pauses the search until it settles again.
    h.act(() => h.get().onChangeText('bos'));
    assert.equal(h.get().canSearch, false);
    assert.equal(h.get().debouncedQuery, 'bo');
  });

  it('does not search a single character', () => {
    const h = renderHarness();
    h.type('bo');
    h.type('b');
    assert.equal(h.get().debouncedQuery, '');
    assert.equal(h.get().canSearch, false);
  });

  it('hands the typing token to the pick, then rotates it on the next keystroke', () => {
    const h = renderHarness();
    h.type('nash');
    const typing = h.get().sessionToken;

    let spent = '';
    h.act(() => {
      spent = h.get().endSession();
    });
    assert.equal(spent, typing);
    // Paused after the pick: the spent token is not sent again.
    assert.equal(h.get().canSearch, false);

    // Showing the picked name does not search either.
    h.act(() => h.get().showText('Nashville'));
    h.act(() => mock.timers.tick(1000));
    assert.equal(h.get().text, 'Nashville');
    assert.equal(h.get().canSearch, false);

    h.type('Nashville T');
    const next = h.searched.at(-1)!;
    assert.equal(next.query, 'Nashville T');
    assert.notEqual(next.sessionToken, typing);
    // Only settled text was ever searched; the old text was not refired
    // with the new token.
    assert.deepEqual(
      h.searched.map((s) => s.query),
      ['nash', 'Nashville T'],
    );
  });

  it('drops a pending debounce when a suggestion is picked', () => {
    const h = renderHarness();
    h.type('nash');
    h.act(() => h.get().onChangeText('nashv'));
    h.act(() => {
      h.get().endSession();
    });
    h.act(() => mock.timers.tick(1000));
    assert.equal(h.get().debouncedQuery, 'nash');
    assert.equal(h.get().canSearch, false);
  });

  it('starts a new session after the box is cleared', () => {
    const h = renderHarness();
    h.type('chi');
    const first = h.get().sessionToken;
    h.type('');
    assert.equal(h.get().canSearch, false);
    assert.equal(h.get().debouncedQuery, '');
    h.type('den');
    assert.equal(h.searched.at(-1)!.query, 'den');
    assert.notEqual(h.searched.at(-1)!.sessionToken, first);
  });

  it('starts a new session after an idle gap, without refiring the old text', () => {
    let t = 0;
    const h = renderHarness({ now: () => t });
    h.type('aus');
    const first = h.get().sessionToken;
    t += 4 * 60_000;
    h.act(() => h.get().onChangeText('aust'));
    // The token rotated on the keystroke, while the search was paused.
    assert.notEqual(h.get().sessionToken, first);
    assert.equal(h.get().canSearch, false);
    h.act(() => mock.timers.tick(300));
    assert.deepEqual(
      h.searched.map((s) => s.query),
      ['aus', 'aust'],
    );
  });

  it('takes a custom debounce', () => {
    const h = renderHarness({ debounceMs: 350 });
    h.act(() => h.get().onChangeText('sf'));
    h.act(() => mock.timers.tick(349));
    assert.equal(h.get().canSearch, false);
    h.act(() => mock.timers.tick(1));
    assert.equal(h.get().canSearch, true);
  });

  it('pauses the search on a daily limit until it resets', () => {
    let t = Date.parse('2026-12-12T17:00:00.000Z');
    const h = renderHarness({ now: () => t });
    h.type('gar');
    h.act(() => h.get().reportError(limitError('2026-12-13T00:00:00.000Z')));
    assert.equal(h.get().dailyLimit?.limit, 'places');
    assert.equal(h.get().canSearch, false);

    // More typing sends nothing.
    const before = h.searched.length;
    h.type('gard');
    assert.equal(h.searched.length, before);
    assert.equal(h.get().dailyLimit?.limit, 'places');

    // At the reset the notice clears and the search runs again.
    t = Date.parse('2026-12-13T00:00:00.000Z');
    h.act(() => mock.timers.tick(7 * 60 * 60_000));
    assert.equal(h.get().dailyLimit, null);
    assert.equal(h.get().canSearch, true);
  });

  it('ignores errors that are not a daily limit', () => {
    const h = renderHarness();
    h.type('gar');
    h.act(() => h.get().reportError(null));
    h.act(() => h.get().reportError(new Error('boom')));
    h.act(() => h.get().reportError({ data: { dailyLimit: null, httpStatus: 429 } }));
    assert.equal(h.get().dailyLimit, null);
    assert.equal(h.get().canSearch, true);
  });

  it('pauses for a minute when the reset time is unreadable, and replaces an earlier pause', () => {
    const h = renderHarness();
    h.type('gar');
    h.act(() => h.get().reportError(limitError('2099-01-01T00:00:00.000Z')));
    h.act(() => h.get().reportError(limitError('garbage')));
    assert.equal(h.get().dailyLimit?.resetsAt, 'garbage');
    h.act(() => mock.timers.tick(60_000));
    assert.equal(h.get().dailyLimit, null);
  });

  it('clears its timers on unmount', () => {
    const h = renderHarness();
    h.act(() => h.get().onChangeText('gar'));
    h.act(() => h.get().reportError(limitError('2099-01-01T00:00:00.000Z')));
    h.act(() => h.renderer.unmount());
    // Nothing left to fire into an unmounted hook.
    mock.timers.tick(10 * 60_000);
  });
});
