"use client";

import { useCallback, useState } from "react";

/**
 * Google Places autocomplete session tokens.
 *
 * Google bills an autocomplete session as a unit: every keystroke request
 * of one typing session plus the details call that ends it, as long as
 * they all carry the same token. So a search box mints ONE token when the
 * user starts typing, sends it with every `enrichment.searchPlaces`
 * request and with the `placeDetails` / `venues.createFromPlace` call made
 * on a pick, and never sends it again after that.
 */

/** Google expires a session after a few idle minutes; start a new one. */
export const PLACES_SESSION_IDLE_MS = 3 * 60_000;

/** A UUID v4, which satisfies the API's `^[A-Za-z0-9_-]{16,64}$`. */
export function newPlacesSessionToken(): string {
  return crypto.randomUUID();
}

export interface PlacesSession {
  /**
   * The token for the next autocomplete request. Starts a new session
   * when there is none, when the last one ended with a pick, or when the
   * box sat idle past `idleMs`.
   */
  current(): string;
  /**
   * The token for the details / createFromPlace call that ends the
   * session. It is never handed out again.
   */
  end(): string;
  /** Drop the session (box cleared or closed). */
  reset(): void;
}

export function createPlacesSession(
  opts: { mint?: () => string; now?: () => number; idleMs?: number } = {},
): PlacesSession {
  const mint = opts.mint ?? newPlacesSessionToken;
  const now = opts.now ?? Date.now;
  const idleMs = opts.idleMs ?? PLACES_SESSION_IDLE_MS;
  let token: string | null = null;
  let lastUsedAt = 0;

  return {
    current() {
      const t = now();
      if (token === null || t - lastUsedAt > idleMs) token = mint();
      lastUsedAt = t;
      return token;
    },
    end() {
      // A pick with no open session (nothing was typed) still gets a
      // token of its own, so the details call is well formed.
      const spent = token ?? mint();
      token = null;
      return spent;
    },
    reset() {
      token = null;
    },
  };
}

export interface PlacesSessionHandle {
  /** Stable for a whole typing session; goes in the searchPlaces input. */
  sessionToken: string;
  /**
   * True from a pick (or a cleared box) until the user types again.
   * Searches stay paused while it is, so a spent token is never sent
   * with another request.
   */
  ended: boolean;
  /** Call when the search text changes. */
  touch: () => void;
  /** Call on a pick; returns the token for the details / create call. */
  end: () => string;
  /** Call when the box is cleared: the next keystroke starts a new session. */
  reset: () => void;
}

/**
 * React binding for one search box. The token lives in state so it is
 * part of the query input, and it only changes on `touch()` (a keystroke),
 * never between renders.
 */
export function usePlacesSession(
  opts: { mint?: () => string; now?: () => number; idleMs?: number } = {},
): PlacesSessionHandle {
  const [session] = useState(() => createPlacesSession(opts));
  const [state, setState] = useState(() => ({
    sessionToken: session.current(),
    ended: false,
  }));

  const touch = useCallback(() => {
    const sessionToken = session.current();
    setState((prev) =>
      prev.sessionToken === sessionToken && !prev.ended
        ? prev
        : { sessionToken, ended: false },
    );
  }, [session]);

  const end = useCallback(() => {
    const spent = session.end();
    setState((prev) => (prev.ended ? prev : { ...prev, ended: true }));
    return spent;
  }, [session]);

  const reset = useCallback(() => {
    session.reset();
    setState((prev) => (prev.ended ? prev : { ...prev, ended: true }));
  }, [session]);

  return { sessionToken: state.sessionToken, ended: state.ended, touch, end, reset };
}
