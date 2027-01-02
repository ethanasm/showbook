"use client";

import { useEffect, useRef } from "react";
import { Check } from "lucide-react";
import { formatClockTime, formatPerformanceDay, groupByMonth } from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import { trpc } from "@/lib/trpc";

/**
 * Which performance of a run to watch: every one still to come, in the
 * venue's own time, as small tiles under their month, so that a long run
 * fits on one screen. A matinee and that evening's show are two tiles.
 * Closing it changes nothing. It stays open until the server has confirmed.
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
  const listRef = useRef<HTMLDivElement>(null);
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
      <Modal title={title} onClose={onClose} size="sm">
        <p className="discover-performances__hint">
          {isWatching ? "Change the performance you’re watching." : "Which performance?"} Times are the venue&rsquo;s.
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
            Couldn&rsquo;t load the performances. Close this and try again, or watch without one.
          </p>
        ) : null}
        <div ref={listRef} className="discover-performances">
          {groupByMonth(choices, thisYear).map((month) => (
            <section key={month.key}>
              <h3 className="discover-performances__month">{month.label}</h3>
              <ul className="discover-performances__grid" aria-label={month.label}>
                {month.performances.map((c) => {
                  const time = formatClockTime(c.localTime) || "No time yet";
                  const room = rooms ? c.room : null;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        // With the month: a run can have a Sat 20 in February and in March.
                        aria-label={[formatPerformanceDay(c.localDate, thisYear), time, room].filter(Boolean).join(", ")}
                        className="discover-performances__tile"
                        aria-pressed={c.id === chosenId}
                        // Not `disabled`, which would drop the focus out of the dialog.
                        aria-disabled={isPending}
                        data-testid={`performance-${c.localDate}-${c.localTime ?? "day"}`}
                        onClick={() => !isPending && (c.id === chosenId ? onClose() : onChoose(c.id))}
                      >
                        <span className="discover-performances__day">
                          {c.day}
                          {c.id === chosenId && <Check size={16} aria-hidden="true" />}
                        </span>{" "}
                        <span>{time}</span>
                        {room && <span className="discover-performances__room"> {room}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <div className="discover-performances__foot">
            <Button
              variant={undecided ? "accent" : "soft"}
              aria-pressed={undecided}
              aria-disabled={isPending}
              data-testid="performance-undecided"
              icon={undecided ? <Check aria-hidden="true" /> : undefined}
              onClick={() => !isPending && (undecided ? onClose() : onChoose(null))}
            >
              {undecided ? "Watching without a date" : "Watch without a date"}
            </Button>
            {isWatching && (
              <Button variant="danger" aria-disabled={isPending} onClick={() => !isPending && onRemove()}>
                Stop watching
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
