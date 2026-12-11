"use client";

import type { KeyboardEvent } from "react";
import type { ShowTabBadges, ShowTabKey } from "./types";
import "../design-system/datebook.css";
import "./show-tabs.css";

interface ShowTabBarProps {
  active: ShowTabKey;
  badges: ShowTabBadges;
  onSelect: (next: ShowTabKey) => void;
  /** Tabs to omit from the bar (e.g. `setlist` for theatre/comedy shows). */
  hiddenTabs?: readonly ShowTabKey[];
}

const TABS: { key: ShowTabKey; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "setlist", label: "Setlist" },
  { key: "media", label: "Media" },
  { key: "notes", label: "Notes" },
];

/**
 * Tab bar as Datebook chips. Labels never change across pre/post show,
 * only the counts beside them do. Under 600 the row scrolls sideways.
 * Arrow keys, Home and End move between tabs (WAI-ARIA tabs pattern).
 */
export function ShowTabBar({ active, badges, onSelect, hiddenTabs }: ShowTabBarProps) {
  const hidden = new Set(hiddenTabs ?? []);
  const visibleTabs = TABS.filter((tab) => !hidden.has(tab.key));

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const idx = visibleTabs.findIndex((t) => t.key === active);
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % visibleTabs.length;
    else if (e.key === "ArrowLeft")
      next = (idx - 1 + visibleTabs.length) % visibleTabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = visibleTabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const key = visibleTabs[next]!.key;
    onSelect(key);
    e.currentTarget
      .querySelector<HTMLButtonElement>(`#show-tab-${key}`)
      ?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label="Show sections"
      data-testid="show-tab-bar"
      className="sd-tabs"
      onKeyDown={onKeyDown}
    >
      {visibleTabs.map((tab) => {
        const isActive = tab.key === active;
        const badge = badges[tab.key];
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-controls={`show-tab-panel-${tab.key}`}
            id={`show-tab-${tab.key}`}
            tabIndex={isActive ? 0 : -1}
            data-testid={`show-tab-${tab.key}`}
            className={`dbk-chip${isActive ? " dbk-chip--on" : ""}`}
            onClick={() => onSelect(tab.key)}
          >
            <span>{tab.label}</span>
            {badge != null && (
              <span
                data-testid={`show-tab-${tab.key}-badge`}
                className="dbk-chip__count"
              >
                {badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
