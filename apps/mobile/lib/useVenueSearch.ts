/**
 * Hybrid venue typeahead helper for the Add/Edit Show forms.
 *
 * The previous implementation only queried `venues.search` (local DB
 * ILIKE on the venue name), which couldn't find Broadway theatres or
 * any venue the user hadn't already logged. This helper fires
 * `venues.search` and `enrichment.searchPlaces` in parallel, dedupes
 * Google Places hits that already map to a local venue (by
 * `googlePlaceId`), and exposes a `resolvePlace` call that materializes
 * a Places suggestion into a real venue via `venues.createFromPlace`.
 *
 * The hook is stateful (suggestions + loading) so the parent screen
 * only has to pipe `runSearch` into VenueTypeahead's `onSearch` and
 * pass the suggestions back. Two unrelated calls staying in lockstep
 * is what `setVenueResults` / `setVenueLoading` used to do
 * inline in `add/form.tsx` and `show/[id]/edit.tsx`.
 *
 * It also owns the Google Places session (`lib/places-session.ts`): one
 * token per typing session, sent with every `searchPlaces` request and
 * with the `createFromPlace` call that ends it, then replaced. And it
 * reports a daily-limit refusal of the Places side as `dailyLimit`, so
 * the typeahead can say venue search is paused while the local matches
 * and a hand-typed venue keep working.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import type { VenueSuggestion } from '../components/VenueTypeahead';
import { getDailyLimit, type DailyLimitInfo } from './daily-limit';
import { createPlacesSession, type PlacesSession } from './places-session';

/**
 * Subset of the tRPC vanilla client we depend on. Typing as `unknown`
 * avoids dragging in the full router type — these are exercised by the
 * mobile tests through a hand-rolled fake, and at runtime the actual
 * client is type-checked at the call site.
 */
export interface VenueSearchTrpcClient {
  venues: {
    search: {
      query: (input: { query: string }) => Promise<
        Array<{
          id: string;
          name: string;
          city: string | null;
          stateRegion: string | null;
          country: string | null;
          googlePlaceId: string | null;
        }>
      >;
    };
    createFromPlace: {
      mutate: (input: {
        placeId: string;
        name?: string;
        sessionToken?: string;
      }) => Promise<{
        id: string;
        name: string;
        city: string | null;
        stateRegion: string | null;
        country: string | null;
      }>;
    };
  };
  enrichment: {
    searchPlaces: {
      query: (input: {
        query: string;
        types?: 'venue' | 'city';
        sessionToken?: string;
      }) => Promise<
        Array<{
          placeId: string;
          displayName: string;
          formattedAddress: string;
        }>
      >;
    };
  };
}

export interface UseVenueSearch {
  suggestions: VenueSuggestion[];
  loading: boolean;
  /**
   * Set when Google Places refused the search, or a pick, because of a
   * daily limit. Local matches still arrive in `suggestions`. Cleared by
   * the next search Places answers.
   */
  dailyLimit: DailyLimitInfo | null;
  /** Fire the parallel local + Places lookup for the given query. */
  runSearch: (q: string) => void;
  /**
   * Drop the Places session. Call when the search box is cleared, so the
   * next search starts a session of its own.
   */
  resetSession: () => void;
  /**
   * Materialize a Google Places suggestion into a real venue. `name` is
   * the picked suggestion's display name (the server no longer asks
   * Google for one). Ends the Places session. Throws if the underlying
   * mutation fails so the caller can toast.
   */
  resolvePlace: (placeId: string, name?: string) => Promise<{
    id: string;
    name: string;
    city: string | null;
    stateRegion: string | null;
    country: string | null;
  }>;
}

/**
 * Merge local DB venues and Google Places suggestions into a single
 * typeahead list. Local venues come first (they're what the user has
 * touched before); Google Places hits whose `placeId` is already
 * represented by a local venue's `googlePlaceId` are dropped so the
 * user doesn't see the same place twice. Exported for unit testing.
 */
export function mergeVenueSuggestions(
  local: Array<{
    id: string;
    name: string;
    city: string | null;
    stateRegion: string | null;
    country: string | null;
    googlePlaceId: string | null;
  }>,
  places: Array<{ placeId: string; displayName: string; formattedAddress: string }>,
): VenueSuggestion[] {
  const localPlaceIds = new Set(
    local.map((r) => r.googlePlaceId).filter((v): v is string => Boolean(v)),
  );
  const localSuggestions: VenueSuggestion[] = local.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    stateRegion: r.stateRegion,
    country: r.country,
  }));
  const placesSuggestions: VenueSuggestion[] = places
    .filter((p) => !localPlaceIds.has(p.placeId))
    .map((p) => ({
      id: `place:${p.placeId}`,
      name: p.displayName,
      placeId: p.placeId,
      formattedAddress: p.formattedAddress ? p.formattedAddress : undefined,
    }));
  return [...localSuggestions, ...placesSuggestions];
}

export interface UseVenueSearchOptions {
  /** Mints a Places session token: `newPlacesSessionToken` in the app. */
  mintToken: () => string;
  /** Clock override for tests. */
  now?: () => number;
}

export function useVenueSearch(
  client: VenueSearchTrpcClient,
  opts: UseVenueSearchOptions,
): UseVenueSearch {
  const [suggestions, setSuggestions] = useState<VenueSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [dailyLimit, setDailyLimit] = useState<DailyLimitInfo | null>(null);
  // One Places session per typing session, created once per mount. The
  // search runs imperatively, so the token never has to trigger a render.
  const [clock] = useState<() => number>(() => opts.now ?? Date.now);
  const [session] = useState<PlacesSession>(() =>
    createPlacesSession({ mint: opts.mintToken, now: opts.now }),
  );
  // A daily limit holds until its reset. Until then skip the Places call
  // (it would only be refused again) and keep searching local venues.
  const limitedUntilRef = useRef<{ info: DailyLimitInfo; until: number } | null>(null);
  // A monotonically increasing token guards against out-of-order
  // responses: if the user keeps typing, only the most recent
  // `runSearch` should win when its results finally arrive.
  const tokenRef = useRef(0);

  const runSearch = useCallback(
    (q: string) => {
      const myToken = ++tokenRef.current;
      setLoading(true);
      const limited = limitedUntilRef.current;
      const placesPaused = limited !== null && clock() < limited.until;
      if (limited !== null && !placesPaused) limitedUntilRef.current = null;
      Promise.allSettled([
        client.venues.search.query({ query: q }),
        placesPaused
          ? Promise.reject(Object.assign(new Error('paused'), { dailyLimit: limited.info }))
          : client.enrichment.searchPlaces.query({
              query: q,
              types: 'venue',
              sessionToken: session.current(),
            }),
      ])
        .then(([localRes, placesRes]) => {
          if (myToken !== tokenRef.current) return;
          const local = localRes.status === 'fulfilled' ? localRes.value : [];
          const places = placesRes.status === 'fulfilled' ? placesRes.value : [];
          const limit = placesRes.status === 'rejected' ? getDailyLimit(placesRes.reason) : null;
          if (limit && !placesPaused) {
            const until = Date.parse(limit.resetsAt);
            // An unreadable reset time pauses Places for a minute.
            limitedUntilRef.current = {
              info: limit,
              until: Number.isFinite(until) ? until : clock() + 60_000,
            };
          }
          setDailyLimit(limit);
          // Both calls can fail (offline, rate-limited, missing API key);
          // we still want to show whichever side succeeded.
          setSuggestions(
            mergeVenueSuggestions(
              Array.isArray(local) ? local : [],
              Array.isArray(places) ? places : [],
            ),
          );
        })
        .finally(() => {
          if (myToken === tokenRef.current) setLoading(false);
        });
    },
    [client, session, clock],
  );

  const resolvePlace = useCallback(
    async (placeId: string, name?: string) => {
      try {
        return await client.venues.createFromPlace.mutate({
          placeId,
          ...(name ? { name } : {}),
          // The pick ends the typing session; this token is not reused.
          sessionToken: session.end(),
        });
      } catch (err) {
        const limit = getDailyLimit(err);
        if (limit) setDailyLimit(limit);
        throw err;
      }
    },
    [client, session],
  );

  const resetSession = useCallback(() => session.reset(), [session]);

  return useMemo(
    () => ({ suggestions, loading, dailyLimit, runSearch, resolvePlace, resetSession }),
    [suggestions, loading, dailyLimit, runSearch, resolvePlace, resetSession],
  );
}
