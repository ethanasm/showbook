"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/design-system/Button";

export type FollowListItem = {
  id: string;
  name: string;
  /** The item's own page, when it has one (venues, artists). */
  href?: string;
  /** Secondary line: a venue's city, a region's radius. */
  label?: string;
  /** Upcoming announcements in the feed for this item. */
  count: number;
  /** A region the user paused before pausing was removed: out of the feed
   *  and the daily email until resumed. */
  paused?: boolean;
};

/**
 * One section of the Discover "Following" panel (venues, artists, or
 * regions): the follow control, the count against the per-user limit, and
 * a management row per item (name, upcoming count, ingest-pending dot,
 * Unfollow).
 */
export function FollowList({
  title,
  testId,
  limitHint,
  addControl,
  items,
  emptyText,
  highlightedId,
  pendingIds,
  unfollowLabel,
  onUnfollow,
  onResume,
}: {
  title: string;
  testId: string;
  /** "4 / 100 venues" or "Maximum 100 venues". */
  limitHint: string;
  /** The follow affordance: a button, or the inline artist search. */
  addControl: ReactNode;
  items: FollowListItem[];
  emptyText: string;
  /** The item the user just followed, highlighted so it's easy to find. */
  highlightedId?: string | null;
  pendingIds?: Set<string>;
  unfollowLabel: string;
  onUnfollow: (id: string) => void;
  /** Turns a paused item back on. */
  onResume?: (id: string) => void;
}) {
  return (
    <section
      className="discover-rail"
      data-testid={testId}
      aria-label={title}
    >
      <div className="discover-rail__follow">{addControl}</div>
      <div className="discover-rail__follow-hint">{limitHint}</div>

      {items.length === 0 ? (
        <p className="discover-rail__empty">{emptyText}</p>
      ) : (
        <ul className="discover-rail__list">
          {items.map((item) => {
            const pending = pendingIds?.has(item.id) ?? false;
            const sub = [item.label, item.paused ? "Paused" : `${item.count} upcoming`].filter(Boolean).join(" · ");
            return (
              <li
                key={item.id}
                className={`discover-rail__item${highlightedId === item.id ? " discover-rail__item--active" : ""}`}
              >
                <div className="discover-rail__item-body">
                  <div className="discover-rail__item-name">
                    {item.href ? (
                      <Link href={item.href} className="discover-rail__item-link">
                        {item.name}
                      </Link>
                    ) : (
                      item.name
                    )}
                    {pending && (
                      <span
                        aria-label="Loading shows"
                        role="img"
                        className="discover-ingest-dot discover-ingest-dot--inline"
                        data-testid="rail-item-ingest-dot"
                      />
                    )}
                  </div>
                  <div className="discover-rail__item-sub">{sub}</div>
                </div>
                {item.paused && onResume && (
                  <Button
                    variant="soft"
                    size="sm"
                    className="discover-rail__unfollow"
                    onClick={() => onResume(item.id)}
                    aria-label={`Resume ${item.name}`}
                  >
                    Resume
                  </Button>
                )}
                <Button
                  variant="soft"
                  size="sm"
                  className="discover-rail__unfollow"
                  onClick={() => onUnfollow(item.id)}
                  aria-label={`${unfollowLabel} ${item.name}`}
                >
                  Unfollow
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
