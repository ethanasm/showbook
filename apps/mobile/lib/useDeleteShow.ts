/**
 * Delete a show, online or off. It leaves Home and Shows at once; offline,
 * the delete waits in the outbox. Resolves to false when the server refused,
 * after telling the user why.
 */

import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { trpc } from './trpc';
import { useFeedback } from './feedback';
import { toUserMessage } from './errors';
import { saveOrQueue } from './mutations';
import { swallowAlreadyInState } from './write-errors';
import { getCacheOutbox, invalidateAllShowsLists, patchShowsLists } from './cache';

export function useDeleteShow(): (showId: string) => Promise<boolean> {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();

  return React.useCallback(
    async (showId: string) => {
      let restoreLists = (): void => undefined;
      try {
        const outcome = await saveOrQueue({
          mutation: 'shows.delete',
          input: { showId },
          outbox: getCacheOutbox(),
          call: (input) =>
            swallowAlreadyInState(() => utils.client.shows.delete.mutate(input)),
          optimistic: {
            snapshot: () => undefined,
            apply: () => {
              restoreLists = patchShowsLists(queryClient, showId, null);
            },
            rollback: () => {
              restoreLists();
              invalidateAllShowsLists(queryClient, utils);
            },
          },
          reconcile: () => invalidateAllShowsLists(queryClient, utils),
        });
        showToast({
          kind: 'success',
          text:
            outcome.status === 'queued'
              ? `Show deleted. ${outcome.signedOut ? "It'll sync when you sign in again." : "It'll sync when you're back online."}`
              : 'Show deleted',
        });
        return true;
      } catch (err) {
        showToast({ kind: 'error', text: toUserMessage(err, "Couldn't delete the show") });
        return false;
      }
    },
    [queryClient, showToast, utils],
  );
}
