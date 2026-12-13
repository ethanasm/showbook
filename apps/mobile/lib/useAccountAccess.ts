/**
 * The signed-in account's Gmail-import and Spotify switches.
 *
 * Both read false until the query answers, so a gated entry point never
 * flashes for an account that does not have it.
 *
 * Offline: the answer is persisted with every other query (`CacheBridge`),
 * so a launch without a connection reads the last known value. With
 * nothing cached the flags stay false and the entry points stay hidden;
 * every flow behind them needs a connection anyway. The long `gcTime`
 * keeps the persisted row when no screen is reading it (the persister
 * deletes a row when React Query garbage-collects its query).
 */

import { useAuth } from './auth';
import { CACHE_DEFAULTS } from './cache/useCachedQuery';
import { resolveAccountAccess, type AccountAccess } from './account-access';
import { trpc } from './trpc';

export function useAccountAccess(): AccountAccess {
  const { token } = useAuth();
  const query = trpc.account.access.useQuery(undefined, {
    enabled: Boolean(token),
    staleTime: 60_000,
    gcTime: CACHE_DEFAULTS.gcTime,
  });
  return resolveAccountAccess(query.data);
}
