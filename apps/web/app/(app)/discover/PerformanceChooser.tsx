"use client";

import { useEffect, useRef } from "react";
import { Check } from "lucide-react";
import { formatClockTime, formatPerformanceDay } from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import { trpc } from "@/lib/trpc";

/**
 * Which performance of a run to save: every one still to come, in the
 * venue's own time, so a matinee and that evening's show are two rows.
 * Closing it saves nothing. It stays open until the server has confirmed.
 */
export function PerformanceChooser({
  announcementId,
  title,
  isWatching,
  isPending,
  error,
  onChoose,
  onRemove,
  onClose,
}: {
  announcementId: string;
  title: string;
  isWatching: boolean;
  isPending: boolean;
  /** Why the last try didn't save. */
  error: string | null;
  /** Null saves the run with its date left open. */
  onChoose: (performanceId: string | null) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const query = trpc.discover.performances.useQuery({ announcementId });
  const choices = query.data?.performances ?? [];
  const chosenId = isWatching ? query.data?.chosenId : undefined;
  const undecided = chosenId === null && query.data?.savedDate === null;
  const thisYear = String(new Date().getFullYear());
  const rooms = new Set(choices.map((c) => c.room)).size > 1;

  // The dialog takes focus before the list is there, and a new list can be
  // without the row that had it.
  const listRef = useRef<HTMLUListElement>(null);
  const seen = useRef(false);
  useEffect(() => {
    if (!query.data || (seen.current && document.activeElement !== document.body)) return;
    seen.current = true;
    const list = listRef.current;
    (list?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? list?.querySelector("button"))?.focus();
  }, [query.data]);

  return (
    // Events reach the row through the portal, and its menu opens on them.
    <div className="discover-performances-root" onContextMenu={(e) => e.stopPropagation()} onFocus={(e) => e.stopPropagation()}>
      <Modal title={title} onClose={onClose}>
        <p className="discover-performances__hint">
          {isWatching ? "Change the performance you saved." : "Which performance?"} Times are the venue&rsquo;s.
        </p>
        {error && (
          <p role="alert" className="discover-performances__error">
            {error}
          </p>
        )}
        {query.isLoading ? (
          <p className="discover-performances__hint" role="status">
            Loading performances…
          </p>
        ) : query.isError ? (
          <p role="alert" className="discover-performances__error">
            Couldn&rsquo;t load the performances. Close this and try again, or save without one.
          </p>
        ) : null}
        <ul ref={listRef} className="discover-performances" aria-label="Performances">
          {choices.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="discover-performances__row"
                aria-pressed={c.id === chosenId}
                // Not `disabled`, which would drop the focus out of the dialog.
                aria-disabled={isPending}
                data-testid={`performance-${c.localDate}-${c.localTime ?? "day"}`}
                onClick={() => !isPending && (c.id === chosenId ? onClose() : onChoose(c.id))}
              >
                <span className="discover-performances__day">{formatPerformanceDay(c.localDate, thisYear)}</span>
                <span className="discover-performances__time">
                  {formatClockTime(c.localTime) || "Time not listed"}
                  {rooms && c.room ? ` · ${c.room}` : ""}
                </span>
                {c.id === chosenId && <Check size={20} aria-hidden="true" />}
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className="discover-performances__row"
              aria-pressed={undecided}
              aria-disabled={isPending}
              data-testid="performance-undecided"
              onClick={() => !isPending && (undecided ? onClose() : onChoose(null))}
            >
              <span className="discover-performances__day">Not sure yet</span>
              <span className="discover-performances__time">Save the run without a date</span>
              {undecided && <Check size={20} aria-hidden="true" />}
            </button>
          </li>
        </ul>
        {isWatching && (
          <Button variant="soft" aria-disabled={isPending} onClick={() => !isPending && onRemove()}>
            Remove from Saved
          </Button>
        )}
      </Modal>
    </div>
  );
}
