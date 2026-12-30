"use client";

import type React from "react";
import { Bookmark, Check } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { Button } from "@/components/design-system/Button";
import { SHOW_STATE_LABELS, SHOW_STATE_ACTIONS } from "@showbook/shared";

/**
 * Save / Saved toggle for a single announcement row: the one inline
 * button a Discover row keeps. Owns its mutations + nav-count
 * invalidation; the parent controls the "is this row currently watched"
 * boolean and is notified on each optimistic toggle so the list stays in
 * sync. The label stays visible at every width: rows have no bare icon
 * buttons.
 */
export function WatchButton({
  announcementId,
  isWatching,
  onToggle,
}: {
  announcementId: string;
  isWatching: boolean;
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
    onSuccess: () => {
      onToggle(announcementId, false);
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
