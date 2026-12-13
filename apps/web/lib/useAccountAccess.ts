"use client";

import { trpc } from "@/lib/trpc";
import { resolveAccountAccess, type AccountAccess } from "@/lib/account-access";

/**
 * The signed-in account's Gmail-import and Spotify switches.
 *
 * Both read false until the query answers (and if it fails), so a gated
 * entry point never flashes for an account that does not have it. Only the
 * Spotify entry points are gated on it. Every caller shares one cache
 * entry.
 */
export function useAccountAccess(): AccountAccess {
  const query = trpc.account.access.useQuery(undefined, { staleTime: 60_000 });
  return resolveAccountAccess(query.data);
}
