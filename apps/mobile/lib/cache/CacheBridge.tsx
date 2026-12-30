/**
 * Mounts the persistent cache once the QueryClient is available:
 *  - opens the SQLite store
 *  - hydrates the QueryClient from disk
 *  - attaches a subscriber that writes successful queries back
 *  - empties the store when the app starts signed out
 *  - registers an AppState listener that refetches on foreground
 *
 * This component renders nothing. It exists so the layout can express
 * "the cache is wired here" without inline `useEffect` noise.
 */

import React from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useAuth } from '../auth';
import {
  attachQueryPersister,
  createSqliteStorage,
  hydrateQueryClient,
  useForegroundSync,
  wipeCachedQueries,
} from './index';

export function CacheBridge({ children }: { children?: React.ReactNode }): React.JSX.Element {
  const queryClient = useQueryClient();
  const { isLoading, user } = useAuth();
  const [hydrated, setHydrated] = React.useState(false);

  React.useEffect(() => {
    let detach: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const storage = await createSqliteStorage();
        if (cancelled) return;
        await hydrateQueryClient(queryClient, { storage });
        if (cancelled) return;
        setHydrated(true);
        detach = attachQueryPersister(queryClient, { storage });
      } catch {
        // Cache failures must never break the app — fall back to the
        // in-memory React Query cache.
      }
    })();
    return () => {
      cancelled = true;
      detach?.();
    };
  }, [queryClient]);

  // Sign-out empties the store, but the app can be killed before that is done.
  // Whatever is left belongs to an account that is no longer signed in.
  const startedSignedOut = React.useRef<boolean | null>(null);
  React.useEffect(() => {
    if (!isLoading) startedSignedOut.current ??= !user;
    if (!hydrated || !startedSignedOut.current) return;
    startedSignedOut.current = false;
    // Hydrated queries have no screen reading them yet.
    queryClient.removeQueries({ type: 'inactive' });
    void wipeCachedQueries();
  }, [hydrated, isLoading, user, queryClient]);

  useForegroundSync(queryClient);

  return <>{children}</>;
}
