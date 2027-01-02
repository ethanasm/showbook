"use client";

import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@showbook/api";
import { trpc } from "@/lib/trpc";

export type ShowSchedule = NonNullable<inferRouterOutputs<AppRouter>["schedule"]["forShow"]>;

/**
 * The show page's own read of it. Read again on opening, and after the
 * connection was gone together with the show itself (`useReadTogether`).
 */
export function useScheduleRead(showId: string) {
  return trpc.schedule.forShow.useQuery({ showId }, { enabled: Boolean(showId), staleTime: 0, refetchOnReconnect: false });
}

/** What changed about a show and what was set about it. Null while schedule changes are switched off. */
export function useShowSchedule(showId: string): ShowSchedule | null {
  const query = trpc.schedule.forShow.useQuery({ showId }, { enabled: Boolean(showId), refetchOnReconnect: false });
  return query.data ?? null;
}

/** Reads it again after a save. A save that failed says so by itself (`lib/trpc.tsx`). */
export function useRefreshSchedule(showId: string) {
  const utils = trpc.useUtils();
  return () => utils.schedule.forShow.invalidate({ showId });
}
