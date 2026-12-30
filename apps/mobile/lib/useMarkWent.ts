/**
 * "I went" with an Undo in the message that follows, online or off. Every
 * screen that offers it goes through this hook, so none can move a show to
 * Past without a way back.
 */

import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { SHOW_STATE_LABELS } from '@showbook/shared';
import { trpc } from './trpc';
import { useFeedback } from './feedback';
import { toUserMessage } from './errors';
import { queuedMessage, saveOrQueue } from './mutations';
import { getCacheOutbox, invalidateAllShowsLists, patchShowsLists } from './cache';

export function useMarkWent(): (showId: string) => Promise<void> {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const saving = React.useRef(new Set<string>());

  return React.useCallback(
    async (showId: string) => {
      const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
      /** Resolves to what to tell the user, or null once a refusal was shown. */
      const setState = async (
        newState: 'past' | 'ticketed',
        done: string,
      ): Promise<string | null> => {
        let restoreLists = (): void => undefined;
        try {
          const outcome = await saveOrQueue({
            mutation: 'shows.updateState',
            input: { showId, newState },
            outbox: getCacheOutbox(),
            call: (input) => utils.client.shows.updateState.mutate(input),
            optimistic: {
              snapshot: () => queryClient.getQueryData(detailKey),
              apply: () => {
                queryClient.setQueryData(detailKey, (prev: unknown) =>
                  prev && typeof prev === 'object' ? { ...prev, state: newState } : prev,
                );
                restoreLists = patchShowsLists(queryClient, showId, { state: newState });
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
          return outcome.status === 'queued' ? `${done}. ${queuedMessage(outcome)}` : done;
        } catch (err) {
          showToast({ kind: 'error', text: toUserMessage(err, "Couldn't save that") });
          return null;
        }
      };

      // A second tap while the first is being saved.
      if (saving.current.has(showId)) return;
      saving.current.add(showId);
      const marked = await setState('past', `Marked as ${SHOW_STATE_LABELS.past}`);
      saving.current.delete(showId);
      if (!marked) return;
      showToast({
        kind: 'success',
        text: marked,
        // Longer than usual: it is the only way back.
        durationMs: 10_000,
        action: {
          label: 'Undo',
          onPress: () => {
            void setState('ticketed', `Back to ${SHOW_STATE_LABELS.ticketed}`).then((text) => {
              if (text) showToast({ kind: 'success', text });
            });
          },
        },
      });
    },
    [queryClient, showToast, utils],
  );
}
