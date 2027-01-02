import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Changes made on this phone to a copy that was read from the server. The
 * time of that read stays, because the show page goes by it to say how old
 * the plan is and whether it still has to be read again (`useCatchUp`).
 */
export function savedCopy<T = unknown>(client: QueryClient, key: QueryKey) {
  const readAt = () => client.getQueryState(key)?.dataUpdatedAt;
  return {
    snapshot: () => ({ data: client.getQueryData<T>(key), updatedAt: readAt() }),
    change: (to: (prev: T | undefined) => T | undefined) => {
      client.setQueryData<T>(key, to, { updatedAt: readAt() });
    },
    rollback: ({ data, updatedAt }: { data: T | undefined; updatedAt: number | undefined }) => {
      client.setQueryData<T>(key, data, { updatedAt });
    },
  };
}
