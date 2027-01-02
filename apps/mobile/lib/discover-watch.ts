/**
 * Shared "follow / unfollow" toggle for Discover announcements.
 *
 * Both the Discover tab and the venue / artist detail screens reach for
 * this hook so the optimistic cache patch and outbox plumbing stay in one
 * place. The optimistic step writes the new id-set into the shared
 * `watchedAnnouncementIds` cache key; callers pass an `onReconcile`
 * callback to invalidate any screen-specific queries (e.g. a venue's
 * `userShows` list, where the newly-created watching show needs to show
 * up after the round-trip).
 *
 * Filtering the on-screen "upcoming" list by membership in the watched
 * set gives the requested "row vanishes from Upcoming, drops into Your
 * Shows" UX without a second optimistic step — the cache key is the
 * single source of truth.
 */

import React from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { runOptimisticMutation } from './mutations';
import { cacheSession, getCacheOutbox, invalidateShowsList, useCachedQuery } from './cache';
import { useFeedback } from './feedback';
import { isTerminal } from './write-errors';
import { trpc } from './trpc';

export const WATCHED_IDS_CACHE_KEY = ['mobile', 'discover', 'watchedAnnouncementIds'] as const;

export const SAVED_SHOWS_CACHE_KEY = ['mobile', 'discover', 'savedShows'] as const;

/** The user's own show behind an announcement, once they have tickets. */
export interface SavedShow {
  announcementId: string;
  showId: string;
  state: 'ticketed' | 'past';
}

/**
 * Announcements the user has tickets for or has been to, by id. Those rows
 * open the show instead of offering Watch: the server won't unwatch them.
 */
export function useSavedShows(enabled: boolean): ReadonlyMap<string, SavedShow> {
  const utils = trpc.useUtils();
  const query = useCachedQuery<SavedShow[]>({
    queryKey: SAVED_SHOWS_CACHE_KEY,
    queryFn: () => utils.client.discover.savedShows.query(),
    enabled,
    refetchOnMount: 'always',
  });
  return React.useMemo(
    () => new Map((query.data ?? []).map((s) => [s.announcementId, s])),
    [query.data],
  );
}

/** Resolves true once the server has made the change, which Undo needs. */
export type WatchToggle = (
  announcementId: string,
  currentlyWatching: boolean,
  /**
   * A choice from the performance sheet: save this one, or null for "not
   * sure yet". It saves or moves the show even when it is already watched.
   */
  pick?: { performanceId: string | null },
) => Promise<WatchResult>;

/**
 * False when nothing changed on the server (yet). `restorable` is false when
 * the show that went held something watching it again wouldn't bring back.
 */
export type WatchResult = false | { restorable: boolean };

export const performancesCacheKey = (announcementId: string) =>
  ['mobile', 'discover', 'performances', announcementId] as const;

export interface UseToggleWatchOptions {
  /** Screen-specific cache invalidations to run after a successful mutation. */
  onReconcile?: () => void;
}

export function useToggleWatch(opts: UseToggleWatchOptions = {}): WatchToggle {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const { onReconcile } = opts;

  return React.useCallback(
    async (announcementId, watching, pick) => {
      const currentlyWatching = watching && !pick;
      let changed: WatchResult = { restorable: true };
      try {
        // Stop a refetch already in flight from landing on top of the
        // optimistic write. Awaited because cancelling also restores the
        // query's pre-fetch data.
        const session = cacheSession();
        await queryClient.cancelQueries({ queryKey: WATCHED_IDS_CACHE_KEY });
        if (cacheSession() !== session) return false;
        await runOptimisticMutation<
          { announcementId: string; performanceId?: string | null },
          readonly string[] | null,
          unknown
        >({
          mutation: currentlyWatching ? 'discover.unwatchlist' : 'discover.watchlist',
          input: { announcementId, ...pick },
          outbox: getCacheOutbox(),
          call: async (input) => {
            if (!currentlyWatching) return utils.client.discover.watchlist.mutate(input);
            const result = await utils.client.discover.unwatchlist.mutate(input);
            // Marked as ticketed since this list loaded: the show stays.
            if (result.success === false) {
              changed = false;
              showToast({
                kind: 'info',
                text: 'You have tickets for this one, so it stays in your shows.',
              });
            } else {
              changed = { restorable: result.restorable !== false };
            }
            return result;
          },
          optimistic: {
            snapshot: () =>
              queryClient.getQueryData<readonly string[]>(WATCHED_IDS_CACHE_KEY) ??
              null,
            apply: () => {
              queryClient.setQueryData<readonly string[]>(
                WATCHED_IDS_CACHE_KEY,
                (prev) => {
                  const list = prev ?? [];
                  if (currentlyWatching) {
                    return list.filter((id) => id !== announcementId);
                  }
                  return list.includes(announcementId)
                    ? list
                    : [...list, announcementId];
                },
              );
            },
            rollback: (snap) => {
              if (snap) {
                queryClient.setQueryData(WATCHED_IDS_CACHE_KEY, snap);
              } else {
                // Nothing was loaded before the tap, and the tap cancelled
                // the first load, so there is no old list to put back
                // (setQueryData ignores undefined). Start over and refetch.
                void queryClient.resetQueries({ queryKey: WATCHED_IDS_CACHE_KEY });
              }
            },
          },
          reconcile: () => {
            void queryClient.invalidateQueries({ queryKey: WATCHED_IDS_CACHE_KEY });
            void queryClient.invalidateQueries({ queryKey: SAVED_SHOWS_CACHE_KEY });
            void queryClient.invalidateQueries({ queryKey: performancesCacheKey(announcementId) });
            void utils.shows.detail.invalidate();
            void utils.shows.list.invalidate();
            invalidateShowsList(queryClient);
            onReconcile?.();
          },
        });
        return changed;
      } catch (err) {
        // The server said no, so it isn't waiting to be sent.
        if (pick && isTerminal(err)) {
          void queryClient.invalidateQueries({ queryKey: performancesCacheKey(announcementId) });
          const { message, data } = err as { message: string; data?: { code?: string } };
          showToast({ kind: 'error', text: data?.code === 'BAD_REQUEST' ? message : "That didn't save." });
          return false;
        }
        showToast({
          kind: 'info',
          text: currentlyWatching
            ? "We'll remove it when you're back online."
            : "We'll save it when you're back online.",
        });
        return false;
      }
    },
    [utils, queryClient, showToast, onReconcile],
  );
}
