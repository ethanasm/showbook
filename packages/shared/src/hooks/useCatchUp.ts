import { useEffect, useState } from 'react';

const TRY_AGAIN_MS = 15_000;

/**
 * For a page people rely on with a poor connection: reads it again as soon as
 * the connection is back, however fresh the copy on screen still counts as,
 * and keeps trying until that works. True while the copy may be out of date.
 * Pair it with `refetchOnReconnect: false`; on a phone react-query doesn't
 * hear about the connection at all.
 */
export function useCatchUp({
  online,
  savedAt,
  failed,
  enabled = true,
  refetch,
}: {
  online: boolean;
  /** When the copy on screen was read (`dataUpdatedAt`). */
  savedAt: number;
  /** The last attempt to read it again didn't work (`isRefetchError`). */
  failed: boolean;
  enabled?: boolean;
  refetch: (options: { cancelRefetch: boolean }) => unknown;
}): boolean {
  const [missed, setMissed] = useState<number | null>(null);
  useEffect(() => {
    if (!online) setMissed(savedAt);
  }, [online, savedAt]);

  const behind = enabled && (!online || failed || missed === savedAt);
  const ask = behind && online;
  useEffect(() => {
    if (!ask) return;
    const read = () => void refetch({ cancelRefetch: false });
    read();
    const again = setInterval(read, TRY_AGAIN_MS);
    return () => clearInterval(again);
  }, [ask, refetch]);
  return behind;
}
