/**
 * State for a search box that runs `enrichment.searchPlaces` through
 * `useQuery` (the region city pickers): the text, its debounced copy, the
 * Google Places session token, and a daily-limit refusal that pauses the
 * search until it resets.
 *
 * The caller owns the query itself:
 *
 *   const box = usePlacesTypeahead({ mint: newPlacesSessionToken });
 *   const search = trpc.enrichment.searchPlaces.useQuery(
 *     { query: box.debouncedQuery, types: 'city', sessionToken: box.sessionToken },
 *     { enabled: box.canSearch, retry: false },
 *   );
 *   useEffect(() => box.reportError(search.error), [search.error, box.reportError]);
 *   // on a pick:
 *   placeDetails.query({ placeId, sessionToken: box.endSession() });
 *
 * `canSearch` is only true once the debounce has caught up with the text,
 * so the query input changes once per settled search and a token rotation
 * (after a pick, a cleared box, or an idle gap) never refires the old
 * text. Pure React (no RN/Expo/tRPC imports) so it runs under node:test.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getDailyLimit, type DailyLimitInfo } from './daily-limit';
import { createPlacesSession, type PlacesSessionOptions } from './places-session';

/** setTimeout overflows past ~24.8 days; a daily limit never needs more. */
const MAX_LIMIT_TIMER_MS = 24 * 60 * 60_000;

export interface PlacesTypeaheadOptions extends PlacesSessionOptions {
  debounceMs?: number;
}

export interface PlacesTypeahead {
  /** What is in the box. */
  text: string;
  /** The settled text; empty under 2 characters. */
  debouncedQuery: string;
  /** Goes in the searchPlaces input. Stable for a typing session. */
  sessionToken: string;
  /** The `enabled` gate for the searchPlaces query. */
  canSearch: boolean;
  /** Set while a daily limit has the search paused. */
  dailyLimit: DailyLimitInfo | null;
  /** The user typed. */
  onChangeText: (value: string) => void;
  /** Put text in the box without searching (the name of a picked place). */
  showText: (value: string) => void;
  /** A suggestion was picked: the token for the placeDetails call. */
  endSession: () => string;
  /** Feed the query's error (or null) in; a daily limit pauses the search. */
  reportError: (err: unknown) => void;
}

export function usePlacesTypeahead(opts: PlacesTypeaheadOptions): PlacesTypeahead {
  const debounceMs = opts.debounceMs ?? 300;
  const [clock] = useState<() => number>(() => opts.now ?? Date.now);
  const [session] = useState(() => createPlacesSession(opts));
  const [text, setText] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [sessionToken, setSessionToken] = useState(() => session.current());
  const [ended, setEnded] = useState(false);
  const [dailyLimit, setDailyLimit] = useState<DailyLimitInfo | null>(null);

  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const limitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (debounceTimer.current !== null) clearTimeout(debounceTimer.current);
      if (limitTimer.current !== null) clearTimeout(limitTimer.current);
    };
  }, []);

  const onChangeText = useCallback(
    (value: string) => {
      setText(value);
      if (debounceTimer.current !== null) clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
      if (value.trim().length === 0) {
        // An emptied box ends the session; the next search starts its own.
        session.reset();
        setEnded(true);
        setDebouncedQuery('');
        return;
      }
      // A keystroke: this is where a session that ended with a pick, or
      // sat idle, gets its fresh token.
      setSessionToken(session.current());
      setEnded(false);
      if (value.length >= 2) {
        debounceTimer.current = setTimeout(() => {
          debounceTimer.current = null;
          setDebouncedQuery(value);
        }, debounceMs);
      } else {
        setDebouncedQuery('');
      }
    },
    [session, debounceMs],
  );

  const showText = useCallback((value: string) => {
    if (debounceTimer.current !== null) clearTimeout(debounceTimer.current);
    debounceTimer.current = null;
    setText(value);
  }, []);

  const endSession = useCallback(() => {
    if (debounceTimer.current !== null) clearTimeout(debounceTimer.current);
    debounceTimer.current = null;
    setEnded(true);
    return session.end();
  }, [session]);

  const reportError = useCallback(
    (err: unknown) => {
      const limit = getDailyLimit(err);
      if (!limit) return;
      setDailyLimit(limit);
      if (limitTimer.current !== null) clearTimeout(limitTimer.current);
      const until = Date.parse(limit.resetsAt);
      // An unreadable reset time pauses the search for a minute.
      const wait = Number.isFinite(until) ? until - clock() : 60_000;
      limitTimer.current = setTimeout(
        () => {
          limitTimer.current = null;
          setDailyLimit(null);
        },
        Math.min(Math.max(wait, 0), MAX_LIMIT_TIMER_MS),
      );
    },
    [clock],
  );

  const canSearch =
    debouncedQuery.length >= 2 &&
    debouncedQuery === text &&
    !ended &&
    dailyLimit === null;

  return {
    text,
    debouncedQuery,
    sessionToken,
    canSearch,
    dailyLimit,
    onChangeText,
    showText,
    endSession,
    reportError,
  };
}
