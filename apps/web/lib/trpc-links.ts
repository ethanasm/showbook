import { httpBatchLink, httpLink, splitLink } from '@trpc/client';
import type { AppRouter } from '@showbook/api';
import superjson from 'superjson';
import { shouldSkipTrpcBatch, TRPC_CLIENT_BATCH_SIZE } from '@showbook/shared';

/**
 * The web client's terminating link. Third-party-backed search procedures
 * (see UNBATCHED_TRPC_PROCEDURES) go out on their own request so a slow
 * Ticketmaster round-trip can't hold back the local results batched
 * alongside them; everything else keeps batching.
 */
export function buildTrpcHttpLink(url: string, fetchImpl?: typeof fetch) {
  return splitLink<AppRouter>({
    condition: (op) => shouldSkipTrpcBatch(op.path),
    true: httpLink({ url, transformer: superjson, fetch: fetchImpl }),
    false: httpBatchLink({
      url,
      maxItems: TRPC_CLIENT_BATCH_SIZE,
      transformer: superjson,
      fetch: fetchImpl,
    }),
  });
}
