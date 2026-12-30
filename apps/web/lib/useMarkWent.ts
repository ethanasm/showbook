"use client";

import { useCallback } from "react";
import { toast } from "sonner";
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
  const { mutate, isPending } = trpc.shows.updateState.useMutation({
    onSuccess: () => {
      void utils.shows.invalidate();
      void utils.performers.invalidate();
      void utils.venues.invalidate();
      void invalidateSidebarCounts();
    },
  });

  const markWent = useCallback(
    (showId: string) => {
      mutate(
        { showId, newState: "past" },
        {
          onSuccess: () => {
            toast.success("Marked as Went", {
              // Longer than the usual five seconds: it is the only way back.
              duration: 10_000,
              action: {
                label: "Undo",
                onClick: () =>
                  mutate(
                    { showId, newState: "ticketed" },
                    { onSuccess: () => toast.success("Back to Have tickets") },
                  ),
              },
            });
          },
        },
      );
    },
    [mutate],
  );

  return { markWent, isPending };
}
