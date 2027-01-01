"use client";

import { useState, type MouseEvent } from "react";
import { Bookmark, Check, Ticket } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { Button } from "@/components/design-system/Button";
import { SHOW_STATE_LABELS, SHOW_STATE_ACTIONS } from "@showbook/shared";
import { PerformanceChooser } from "./PerformanceChooser";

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
 *
 * For a production whose performances we know, the button asks which one
 * first, and later opens the same list to change or remove it.
 */
export function WatchButton({
  announcementId,
  title,
  hasPerformances = false,
  isWatching,
  savedShow,
  onToggle,
}: {
  announcementId: string;
  title: string;
  hasPerformances?: boolean;
  isWatching: boolean;
  /** The user's own show for this row once it is past the watching stage. */
  savedShow?: SavedShow;
  onToggle: (id: string, watching: boolean) => void;
}) {
  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  const [choosing, setChoosing] = useState(false);

  const watchMutation = trpc.discover.watchlist.useMutation({
    onSuccess: () => {
      onToggle(announcementId, true);
      invalidateSidebarCounts();
      utils.shows.invalidate();
      utils.discover.watchedAnnouncementIds.invalidate();
      utils.discover.performances.invalidate({ announcementId });
      close();
    },
    // A change that failed leaves the show they already had.
    onError: () => {
      onToggle(announcementId, hasPerformances && isWatching);
      // The list may be what is out of date.
      if (hasPerformances) utils.discover.performances.invalidate({ announcementId });
    },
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
      utils.discover.performances.invalidate({ announcementId });
      close();
    },
    onError: () => onToggle(announcementId, true),
  });

  const isPending = watchMutation.isPending || unwatchMutation.isPending;

  const failure = watchMutation.error ?? unwatchMutation.error;

  /** An earlier failure isn't shown again the next time it opens. */
  function close() {
    setChoosing(false);
    watchMutation.reset();
    unwatchMutation.reset();
  }

  function handleClick(e: MouseEvent) {
    e.stopPropagation();
    if (isPending) return;
    if (hasPerformances) {
      setChoosing(true);
      return;
    }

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
    <>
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
      {choosing && (
        <PerformanceChooser
          announcementId={announcementId}
          title={title}
          isWatching={isWatching}
          isPending={isPending}
          error={
            // A refusal says what to do instead; anything else can be tried again.
            !failure ? null : failure.data?.code === "BAD_REQUEST" ? failure.message : "That didn’t save. Try again."
          }
          onChoose={(performanceId) => watchMutation.mutate({ announcementId, performanceId })}
          onRemove={() => unwatchMutation.mutate({ announcementId })}
          onClose={close}
        />
      )}
    </>
  );
}
