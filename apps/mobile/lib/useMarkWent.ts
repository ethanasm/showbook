/**
 * Move a show with tickets to Past, online or off. Every screen that offers
 * it goes through this hook.
 */

import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { trpc } from './trpc';
import { useFeedback } from './feedback';
import { toUserMessage } from './errors';
import { queuedMessage, saveOrQueue } from './mutations';
import { getCacheOutbox, invalidateAllShowsLists, patchShowsLists } from './cache';

export function useMarkWent(): (showId: string) => Promise<void> {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();

  return React.useCallback(
    async (showId: string) => {
      const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
      let restoreLists = (): void => undefined;
      try {
        const outcome = await saveOrQueue({
          mutation: 'shows.updateState',
          input: { showId, newState: 'past' as const },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.shows.updateState.mutate(input),
          optimistic: {
            snapshot: () => queryClient.getQueryData(detailKey),
            apply: () => {
              queryClient.setQueryData(detailKey, (prev: unknown) =>
                prev && typeof prev === 'object' ? { ...prev, state: 'past' } : prev,
              );
              restoreLists = patchShowsLists(queryClient, showId, { state: 'past' });
            },
            rollback: (snap) => {
              queryClient.setQueryData(detailKey, snap);
              restoreLists();
              invalidateAllShowsLists(queryClient, utils);
            },
          },
          reconcile: () => {
            invalidateAllShowsLists(queryClient, utils);
            void utils.shows.detail.invalidate({ showId });
          },
        });
        showToast({
          kind: 'success',
          text: outcome.status === 'queued' ? queuedMessage(outcome) : 'Marked as attended',
        });
      } catch (err) {
        showToast({ kind: 'error', text: toUserMessage(err, "Couldn't mark it as attended") });
      }
    },
    [queryClient, showToast, utils],
  );
}
