/**
 * Mounts the persistent cache once the QueryClient is available:
 *  - opens the SQLite store
 *  - hydrates the QueryClient from disk, or empties the store when the app
 *    starts signed out
 *  - attaches a subscriber that writes successful queries back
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
  const signedIn = React.useRef(false);
  signedIn.current = Boolean(user);

  React.useEffect(() => {
    if (isLoading) return;
    // Sign-out empties the store, but the app can be killed before that is
    // done. What is left belongs to an account that is no longer signed in.
    const keep = signedIn.current;
    let detach: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const storage = await createSqliteStorage();
        if (cancelled) return;
        if (keep) await hydrateQueryClient(queryClient, { storage });
        else await wipeCachedQueries();
        if (cancelled) return;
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
  }, [queryClient, isLoading]);

  useForegroundSync(queryClient);

  return <>{children}</>;
}
