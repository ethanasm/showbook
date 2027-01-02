import type { inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '@showbook/api';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { trpc } from '@/lib/trpc';

export type ShowSchedule = NonNullable<inferRouterOutputs<AppRouter>['schedule']['forShow']>;

/**
 * The show page's own read of it. Read again on opening, and after the
 * connection was gone together with the show itself (`useReadTogether`).
 */
export function useScheduleRead(showId: string) {
  return trpc.schedule.forShow.useQuery({ showId }, { enabled: showId.length > 0, staleTime: 0, refetchOnReconnect: false });
}

/** What changed about a show and what was set about it. Null while schedule changes are switched off. */
export function useShowSchedule(showId: string): ShowSchedule | null {
  const query = trpc.schedule.forShow.useQuery({ showId }, { enabled: showId.length > 0, refetchOnReconnect: false });
  return query.data ?? null;
}

/** Saves go straight to the server, never through the offline queue: a reminder is set now or visibly isn't. */
export function useScheduleSave(showId: string) {
  const utils = trpc.useUtils();
  const { showToast } = useFeedback();
  return {
    onSuccess: () => utils.schedule.forShow.invalidate({ showId }),
    onError: (err: unknown) => showToast({ kind: 'error', text: toUserMessage(err, "Couldn't save that. Try again.") }),
  };
}
