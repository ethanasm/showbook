/**
 * "I went" with an Undo in the message that follows. Every screen that
 * offers it goes through this hook, so none can move a show to Past without
 * a way back. Both directions run through the outbox, so they survive a
 * network failure.
 */

import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SHOW_STATE_LABELS } from '@showbook/shared';
import { trpc } from './trpc';
import { useFeedback } from './feedback';
import { runOptimisticMutation } from './mutations';
import { getCacheOutbox, invalidateAllShowsLists } from './cache';

export function useMarkWent(): (showId: string) => Promise<void> {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();

  return React.useCallback(
    async (showId: string) => {
      const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
      const setState = async (newState: 'past' | 'ticketed'): Promise<boolean> => {
        try {
          await runOptimisticMutation({
            mutation: 'shows.updateState',
            input: { showId, newState },
            outbox: getCacheOutbox(),
            call: (input) => utils.client.shows.updateState.mutate(input),
            optimistic: {
              snapshot: () => queryClient.getQueryData(detailKey),
              apply: () => {
                queryClient.setQueryData(detailKey, (prev: unknown) => {
                  if (!prev || typeof prev !== 'object') return prev;
                  return { ...prev, state: newState };
                });
              },
              rollback: (snap) => queryClient.setQueryData(detailKey, snap),
            },
            reconcile: () => {
              invalidateAllShowsLists(queryClient, utils);
              void utils.shows.detail.invalidate({ showId });
            },
          });
          return true;
        } catch (err) {
          showToast({ kind: 'error', text: err instanceof Error ? err.message : 'Failed' });
          return false;
        }
      };

      if (!(await setState('past'))) return;
      showToast({
        kind: 'success',
        text: `Marked as ${SHOW_STATE_LABELS.past}`,
        action: {
          label: 'Undo',
          onPress: () => {
            void setState('ticketed').then((ok) => {
              if (ok) showToast({ kind: 'success', text: `Back to ${SHOW_STATE_LABELS.ticketed}` });
            });
          },
        },
      });
    },
    [queryClient, showToast, utils],
  );
}
