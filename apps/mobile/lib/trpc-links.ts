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
import { httpBatchLink, httpLink, splitLink, type HTTPHeaders, type Operation, type TRPCLink } from '@trpc/client';
import superjson from 'superjson';
import type { AppRouter } from '@showbook/api';
import {
  deviceTimeZone,
  shouldSkipTrpcBatch,
  TIME_ZONE_HEADER,
  TRPC_CLIENT_BATCH_SIZE,
} from '@showbook/shared';

type Token = string | null;

/**
 * Gives each request the session of the moment it was made. Read any later,
 * a request made just before someone signed out could carry the session of
 * whoever signed in next.
 */
function holdToken(getToken: () => Token | Promise<Token>): TRPCLink<AppRouter> {
  return () =>
    ({ op, next }) =>
      next({ ...op, context: { ...op.context, token: getToken() } });
}

const authorization = async (op: Operation): Promise<HTTPHeaders> => {
  const token = await (op.context.token as Token | Promise<Token>);
  return token ? { authorization: `Bearer ${token}` } : {};
};

/** `getToken` may wait, for the session saved on the phone. */
export function buildTrpcHttpLinks(
  url: string,
  getToken: () => Token | Promise<Token>,
  fetchImpl?: typeof fetch,
): TRPCLink<AppRouter>[] {
  // The server decides what is still upcoming by the phone's own day.
  const headers = async (op: Operation): Promise<HTTPHeaders> => {
    const timeZone = deviceTimeZone();
    return { ...(await authorization(op)), ...(timeZone ? { [TIME_ZONE_HEADER]: timeZone } : {}) };
  };
  const http = splitLink<AppRouter>({
    condition: (op) => shouldSkipTrpcBatch(op.path),
    true: httpLink({ url, transformer: superjson, headers: ({ op }) => headers(op), fetch: fetchImpl }),
    false: httpBatchLink({
      url,
      maxItems: TRPC_CLIENT_BATCH_SIZE,
      transformer: superjson,
      // Made in the same moment, so they share a session.
      headers: ({ opList }) => headers(opList[0]),
      fetch: fetchImpl,
    }),
  });
  return [holdToken(getToken), http];
}
