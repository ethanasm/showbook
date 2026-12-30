"use client";

import type React from "react";
import { Bookmark, Check, Ticket } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { Button } from "@/components/design-system/Button";
import { SHOW_STATE_LABELS, SHOW_STATE_ACTIONS } from "@showbook/shared";

export interface SavedShow {
  showId: string;
  state: "ticketed" | "past";
}

/**
 * Save / Saved toggle for a single announcement row: the one inline
 * button a Discover row keeps. Owns its mutations + nav-count
 * invalidation; the parent controls the "is this row currently watched"
 * boolean and is notified on each optimistic toggle so the list stays in
 * sync. The label stays visible at every width: rows have no bare icon
 * buttons. Once the user has tickets there is nothing to unwatch, so the
 * button becomes a link to their show.
 */
export function WatchButton({
  announcementId,
  isWatching,
  savedShow,
  onToggle,
}: {
  announcementId: string;
  isWatching: boolean;
  /** The user's own show for this row once it is past the watching stage. */
  savedShow?: SavedShow;
  onToggle: (id: string, watching: boolean) => void;
}) {
  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();

  const watchMutation = trpc.discover.watchlist.useMutation({
    onSuccess: () => {
      onToggle(announcementId, true);
      invalidateSidebarCounts();
      utils.shows.invalidate();
      utils.discover.watchedAnnouncementIds.invalidate();
    },
    onError: () => onToggle(announcementId, false),
  });

  const unwatchMutation = trpc.discover.unwatchlist.useMutation({
    onSuccess: (result) => {
      // Marked as ticketed since this page loaded: the show stays.
      onToggle(announcementId, !result.success);
      if (!result.success) toast.info("You have tickets for this one, so it stays in your shows.");
      utils.discover.savedShows.invalidate();
      invalidateSidebarCounts();
      utils.shows.invalidate();
      utils.discover.watchedAnnouncementIds.invalidate();
    },
    onError: () => onToggle(announcementId, true),
  });

  const isPending = watchMutation.isPending || unwatchMutation.isPending;

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    if (isPending) return;

    // Optimistic toggle
    onToggle(announcementId, !isWatching);

    if (isWatching) {
      unwatchMutation.mutate({ announcementId });
    } else {
      watchMutation.mutate({ announcementId });
    }
  }

  if (savedShow) {
    return (
      <Button
        variant="soft"
        href={`/shows/${savedShow.showId}`}
        className="discover-watch-btn discover-watch-btn--watching"
        onClick={(e) => e.stopPropagation()}
        icon={
          savedShow.state === "ticketed" ? (
            <Ticket aria-hidden="true" />
          ) : (
            <Check aria-hidden="true" />
          )
        }
      >
        <span className="discover-watch-btn__label">
          {SHOW_STATE_LABELS[savedShow.state]}
        </span>
      </Button>
    );
  }

  return (
    <Button
      variant={isWatching ? "soft" : "ink"}
      className={`discover-watch-btn${isWatching ? " discover-watch-btn--watching" : ""}`}
      onClick={handleClick}
      disabled={isPending}
      icon={isWatching ? <Check aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
    >
      <span className="discover-watch-btn__label">
        {isWatching ? SHOW_STATE_LABELS.watching : SHOW_STATE_ACTIONS.watching}
      </span>
    </Button>
  );
}
