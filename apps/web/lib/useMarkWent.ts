"use client";

import { useCallback, useRef } from "react";
import { toast } from "sonner";
import { SHOW_STATE_LABELS } from "@showbook/shared";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";

/**
 * "I went" with an Undo in the message that follows. Every screen that
 * offers "I went" goes through this, so none can move a show to Past
 * without a way back.
 */
export function useMarkWent() {
  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  const saving = useRef(new Set<string>());
  // The messages are shown from here and not from `mutate`'s own callbacks:
  // those are dropped when the row unmounts (the show just left its list) or
  // when another show is marked before this one is saved.
  const { mutate } = trpc.shows.updateState.useMutation({
    onSuccess: (_result, { showId, newState }) => {
      void utils.shows.invalidate();
      void utils.performers.invalidate();
      void utils.venues.invalidate();
      void invalidateSidebarCounts();
      if (newState !== "past") {
        toast.success("Back to Have tickets");
        return;
      }
      toast.success(`Marked as ${SHOW_STATE_LABELS.past}`, {
        // Longer than the usual five seconds: it is the only way back.
        duration: 10_000,
        action: { label: "Undo", onClick: () => mutate({ showId, newState: "ticketed" }) },
      });
    },
    onSettled: (_result, _error, { showId }) => {
      saving.current.delete(showId);
    },
  });

  const markWent = useCallback(
    (showId: string) => {
      if (saving.current.has(showId)) return;
      saving.current.add(showId);
      mutate({ showId, newState: "past" });
    },
    [mutate],
  );

  return { markWent };
}
