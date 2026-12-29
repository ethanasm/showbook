/**
 * tRPC procedures that call a third-party API (Ticketmaster, Apple
 * Music) while a page or search is waiting. Both clients route these through a
 * non-batched `httpLink` instead of `httpBatchLink`.
 *
 * Why: `httpBatchLink` sends every query fired in the same tick as ONE
 * HTTP request and answers only when every procedure in it has resolved.
 * Global search fires `search.global` (local Postgres, ~10-20ms) and
 * `search.futureShows` (Ticketmaster, ~250-350ms warm, up to its full
 * timeout when TM is slow) together, so the user's own shows, artists and
 * venues were held back until the TM round-trip finished, even though
 * each search surface keeps them as separate queries precisely so the
 * local results can render first. Splitting these out of the batch makes
 * that separation real.
 *
 * Keep the list to procedures that leave the process: unbatching costs
 * one extra HTTP request per call, which is noise next to a third-party
 * round-trip but pure overhead for a local query.
 */
export const UNBATCHED_TRPC_PROCEDURES: ReadonlySet<string> = new Set([
  // Global search "Future shows" section (web Cmd-K + mobile search).
  'search.futureShows',
  // Mobile search "discoverable artists" tail (Ticketmaster attractions).
  'discover.searchArtists',
  // Show page and Discover rail (Apple Music).
  'appleMusic.existingPlaylist',
  'appleMusic.setlistInLibrary',
  'appleMusic.artistsToFollow',
]);

/** True when a tRPC operation at `path` should bypass request batching. */
export function shouldSkipTrpcBatch(path: string): boolean {
  return UNBATCHED_TRPC_PROCEDURES.has(path);
}

/**
 * Most calls the clients put in one batched request. The server refuses a
 * batch over 50 (`apps/web/lib/trpc-request-limits.ts`).
 */
export const TRPC_CLIENT_BATCH_SIZE = 20;
