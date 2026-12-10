"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";

export type FollowListItem = {
  id: string;
  name: string;
  /** Secondary line: a venue's city, a region's radius. */
  label?: string;
  /** Upcoming announcements in the feed for this item. */
  count: number;
};

/**
 * One section of the Discover "Following" panel (venues, artists, or
 * regions). Started life as the left rail that filtered the old per-tab
 * feeds; it keeps the rail's markup and class names, but each row is now a
 * management row (name, upcoming count, ingest-pending dot, explicit
 * Unfollow) rather than a filter.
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
}) {
  return (
    <section className="discover-rail" data-testid={testId}>
      <div className="discover-rail__header">
        <h3 className="discover-rail__title">{title}</h3>
        <span className="discover-rail__follow-hint">{limitHint}</span>
      </div>

      <div className="discover-rail__follow">{addControl}</div>

      {items.length === 0 ? (
        <div className="discover-rail__empty">{emptyText}</div>
      ) : (
        <ul className="discover-rail__list">
          {items.map((item) => {
            const pending = pendingIds?.has(item.id) ?? false;
            return (
              <li
                key={item.id}
                className={`discover-rail__item ${highlightedId === item.id ? "discover-rail__item--active" : ""}`}
              >
                <div className="discover-rail__item-body">
                  <div className="discover-rail__item-name">
                    {item.name}
                    {pending && (
                      <span
                        aria-label="Loading shows"
                        className="discover-ingest-dot discover-ingest-dot--inline"
                        data-testid="rail-item-ingest-dot"
                      />
                    )}
                  </div>
                  {item.label && (
                    <div className="discover-rail__item-nbhd">{item.label}</div>
                  )}
                </div>
                <div
                  className="discover-rail__item-count"
                  title={`${item.count} upcoming`}
                >
                  {item.count}
                </div>
                <button
                  type="button"
                  className="discover-rail__unfollow"
                  onClick={() => onUnfollow(item.id)}
                  aria-label={`${unfollowLabel} ${item.name}`}
                  title={unfollowLabel}
                >
                  <X size={13} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
