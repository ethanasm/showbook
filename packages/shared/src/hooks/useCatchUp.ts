import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

const TRY_AGAIN_MS = 15_000;

/** The copy on screen: fine, offline, being checked, or the server won't say. */
export type CopyState = 'current' | 'offline' | 'checking' | 'refused';

/** An answer that asking again won't change: signed out, not allowed, gone. */
function isRefusal(error: unknown): boolean {
  const status = (error as { data?: { httpStatus?: number } | null } | null)?.data?.httpStatus;
  return status !== undefined && status >= 400 && status < 500 && ![408, 425, 429].includes(status);
}

type Refetch = (options: { cancelRefetch: boolean }) => Promise<{ isSuccess: boolean; dataUpdatedAt: number }>;

interface Read {
  dataUpdatedAt: number;
  error: unknown;
  refetch: Refetch;
}

/**
 * A page made of two reads, as one for `useCatchUp`: as old as the older one,
 * and only read again once both are. `second` may still be on its way.
 */
export function useReadTogether(first: Read, second: Read): { savedAt: number; error: unknown; refetch: Refetch } {
  const [readFirst, readSecond] = [first.refetch, second.refetch];
  const refetch = useCallback<Refetch>(
    async (options) => {
      const [a, b] = await Promise.all([readFirst(options), readSecond(options)]);
      return { isSuccess: a.isSuccess && b.isSuccess, dataUpdatedAt: Math.min(a.dataUpdatedAt, b.dataUpdatedAt) };
    },
    [readFirst, readSecond],
  );
  return {
    savedAt: first.dataUpdatedAt && Math.min(first.dataUpdatedAt, second.dataUpdatedAt || Infinity),
    error: first.error ?? second.error,
    refetch,
  };
}

/**
 * For a page people rely on with a poor connection: reads it again as soon as
 * the connection is back, however fresh the copy on screen still counts as,
 * and keeps trying until that works. Only such a read clears it: a change
 * saved on this device updates the copy too, but says nothing about the rest.
 * Pair it with `refetchOnReconnect: false`; on a phone react-query doesn't
 * hear about the connection at all.
 */
export function useCatchUp({
  id,
  online,
  savedAt,
  error,
  refetch,
}: {
  /** What is on screen, for a pane that shows one thing after another. */
  id: string;
  online: boolean;
  /** `dataUpdatedAt`, 0 until there is something to show. */
  savedAt: number;
  error: unknown;
  refetch: Refetch;
}): CopyState {
  const [wasOffline, setWasOffline] = useState(!online);
  const [backAt, setBackAt] = useState(0);
  const [due, setDue] = useState<string | null>(null);
  // Before the screen is drawn, so the line over the page doesn't blink.
  useLayoutEffect(() => {
    if (wasOffline && online) setBackAt(Date.now());
    setWasOffline(!online);
  }, [online, wasOffline]);

  const missed = (backAt > 0 && savedAt <= backAt) || (savedAt > 0 && Boolean(error));
  useLayoutEffect(() => {
    if (missed) setDue(id);
  }, [missed, id]);

  const behind = missed || due === id;
  const refused = isRefusal(error);
  const ask = behind && online && !refused;
  useEffect(() => {
    if (!ask) return;
    let over = false;
    const read = (first: boolean) => {
      const asked = Date.now();
      // The first one replaces a read from before the connection went. One that
      // a save cancelled also ends in success, with the copy there was.
      void refetch({ cancelRefetch: first }).then(({ isSuccess, dataUpdatedAt }) => {
        if (isSuccess && dataUpdatedAt >= asked && !over) setDue(null);
      });
    };
    read(true);
    const again = setInterval(() => read(false), TRY_AGAIN_MS);
    return () => {
      over = true;
      clearInterval(again);
    };
  }, [ask, id, refetch]);

  if (!online) return 'offline';
  if (!behind) return 'current';
  return refused ? 'refused' : 'checking';
}
