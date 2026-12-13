/**
 * Google Places session tokens: one token per typing session, sent with
 * every searchPlaces request and with the details / createFromPlace call
 * that ends it, then replaced.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLACES_SESSION_IDLE_MS,
  PLACES_SESSION_TOKEN_PATTERN,
  createPlacesSession,
} from '../places-session';

function counterMint() {
  let n = 0;
  return () => `token-${String(++n).padStart(12, '0')}`;
}

describe('createPlacesSession', () => {
  it('keeps one token across the keystrokes of a typing session', () => {
    const session = createPlacesSession({ mint: counterMint(), now: () => 0 });
    const first = session.current();
    assert.equal(session.current(), first);
    assert.equal(session.current(), first);
    assert.match(first, PLACES_SESSION_TOKEN_PATTERN);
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

  it('takes a custom idle window', () => {
    let t = 0;
    const session = createPlacesSession({ mint: counterMint(), now: () => t, idleMs: 10 });
    const first = session.current();
    t += 11;
    assert.notEqual(session.current(), first);
  });

  it('starts a new session after a reset', () => {
    const session = createPlacesSession({ mint: counterMint(), now: () => 0 });
    const first = session.current();
    session.reset();
    assert.notEqual(session.current(), first);
  });

  it('defaults to the wall clock and a three-minute idle window', () => {
    const session = createPlacesSession({ mint: counterMint() });
    assert.equal(session.current(), session.current());
    assert.equal(PLACES_SESSION_IDLE_MS, 180_000);
  });

  it('accepts a UUID v4 as a token', () => {
    assert.match('3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b', PLACES_SESSION_TOKEN_PATTERN);
    assert.doesNotMatch('short', PLACES_SESSION_TOKEN_PATTERN);
  });
});
