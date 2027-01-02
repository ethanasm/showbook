import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * For `setQueryData` with a change made on this phone: keeps the time the copy
 * was last read from the server, which the show page goes by to say how old it
 * is and whether it still has to be read again (`useCatchUp`).
 */
export function readAt(client: QueryClient, key: QueryKey): { updatedAt?: number } {
  return { updatedAt: client.getQueryState(key)?.dataUpdatedAt };
}
