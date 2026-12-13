"use client";

import { useCallback, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { usePlacesSession } from "@/lib/places-session";
import { useStickyDailyLimit } from "@/lib/useStickyDailyLimit";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

/**
 * Wraps the `enrichment.searchPlaces` query with the debounce, the
 * Google Places session token, and the `enrichment.placeDetails` fetch
 * helper. Every venue / city search box on the web goes through it: the
 * Add form, VenueSearchModal, the Preferences venue modal, and the region
 * fields.
 *
 * Caller owns the input text and the selection state; the hook owns the
 * debounce, the query, and the session: one token per typing session,
 * sent with every searchPlaces request and with the details / create call
 * that ends it (`fetchPlaceDetails` or `endSession`), then replaced.
 */
export interface UsePlaceSearchOptions {
  types?: "city" | "venue";
  debounceMs?: number;
  enabled?: boolean;
}

export function usePlaceSearch(query: string, opts: UsePlaceSearchOptions = {}) {
  const debouncedQuery = useDebouncedValue(query, opts.debounceMs ?? 400);
  const utils = trpc.useUtils();
  const enabledByCaller = opts.enabled ?? true;
  const session = usePlacesSession();
  const { touch, end, reset } = session;

  // New text is a keystroke in the session: this is where a session that
  // ended with a pick, or sat idle, gets its fresh token. An emptied box
  // drops the session. The debounce has not settled yet at this point, so
  // the token changes while the query is paused and the key only ever
  // changes with the debounced text.
  useEffect(() => {
    if (query.length === 0) reset();
    else touch();
  }, [query, touch, reset]);

  // `isSettling` is true while the user is mid-keystroke and the debounce
  // hasn't caught up to the live `query` yet. Consumers should treat this
  // the same as `isSearching` for UI gating so stale results from the
  // previous debounce don't flash, and "no results" empty states don't
  // appear before the new request has even fired.
  const isSettling =
    enabledByCaller && query !== debouncedQuery && query.length >= 2;

  // Once a daily limit refuses the search it stays refused until the
  // reset, so stop asking: later keystrokes keep the notice up instead of
  // sending a request each.
  const { limit: dailyLimit, report: reportLimit } = useStickyDailyLimit();

  const search = trpc.enrichment.searchPlaces.useQuery(
    {
      query: debouncedQuery,
      types: opts.types ?? "city",
      sessionToken: session.sessionToken,
    },
    {
      enabled:
        enabledByCaller &&
        debouncedQuery.length >= 2 &&
        // Only search settled text. Without this a keystroke would refire
        // the previous text under the new key.
        query === debouncedQuery &&
        !session.ended &&
        dailyLimit === null,
      retry: false,
    },
  );
  const searchError = search.error;
  useEffect(() => {
    reportLimit(searchError);
  }, [searchError, reportLimit]);

  const fetchPlaceDetails = useCallback(
    (placeId: string) =>
      utils.enrichment.placeDetails.fetch({ placeId, sessionToken: end() }),
    [utils, end],
  );

  return {
    /**
     * The live (not-debounced) input value the hook was called with.
     * Exposed so consumers can gate UI on whether the debounce has
     * caught up: `query === debouncedQuery`.
     */
    query,
    debouncedQuery,
    results: search.data ?? [],
    isSearching: dailyLimit === null && (search.isLoading || isSettling),
    isSettling,
    isSearchError: search.isError,
    /** Set when the search was refused by a daily limit. */
    dailyLimit,
    /**
     * Fetch details for a picked suggestion. Ends the session. NOTE:
     * `name` on the result can be null; use the suggestion's
     * `displayName`.
     */
    fetchPlaceDetails,
    /**
     * End the session for a pick that goes through
     * `venues.createFromPlace`; returns the token to send with it.
     */
    endSession: end,
  };
}

export type PlaceSearch = ReturnType<typeof usePlaceSearch>;
