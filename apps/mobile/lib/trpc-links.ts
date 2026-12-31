/**
 * The mobile client's terminating link. Pure (no RN/Expo imports) so it
 * runs under node:test.
 *
 * Ticketmaster-backed search procedures (see UNBATCHED_TRPC_PROCEDURES)
 * go out on their own request. The search screen fires `search.global`,
 * `search.futureShows`, `discover.searchArtists` and `venues.search` in
 * the same tick; batched, the logbook results waited on both Ticketmaster
 * round-trips.
 */
import { httpBatchLink, httpLink, splitLink, type HTTPHeaders } from '@trpc/client';
import superjson from 'superjson';
import type { AppRouter } from '@showbook/api';
import {
  deviceTimeZone,
  shouldSkipTrpcBatch,
  TIME_ZONE_HEADER,
  TRPC_CLIENT_BATCH_SIZE,
} from '@showbook/shared';

export function buildTrpcHttpLink(
  url: string,
  headers: () => HTTPHeaders | Promise<HTTPHeaders>,
  fetchImpl?: typeof fetch,
) {
  // The server decides what is still upcoming by the phone's own day.
  const withTimeZone = async (): Promise<HTTPHeaders> => {
    const timeZone = deviceTimeZone();
    return { ...(await headers()), ...(timeZone ? { [TIME_ZONE_HEADER]: timeZone } : {}) };
  };
  return splitLink<AppRouter>({
    condition: (op) => shouldSkipTrpcBatch(op.path),
    true: httpLink({ url, transformer: superjson, headers: withTimeZone, fetch: fetchImpl }),
    false: httpBatchLink({
      url,
      maxItems: TRPC_CLIENT_BATCH_SIZE,
      transformer: superjson,
      headers: withTimeZone,
      fetch: fetchImpl,
    }),
  });
}
