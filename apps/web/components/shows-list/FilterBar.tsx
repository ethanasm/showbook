"use client";

import type { ShowKind } from "@/components/design-system";
import { KIND_LABELS } from "@/lib/kind-icons";
import { ALL_KINDS } from "./helpers";
import "@/components/design-system/datebook.css";
import "./shows-list.css";
import { SHOW_STATE_LABELS } from "@showbook/shared";

/**
 * The chip row under the Shows header. Two modes:
 *   - logbook: year chips (All time · 2026 · 2025 · … · Older)
 *   - upcoming: state chips (All · Tickets · Watching), with counts
 * Both share the kind chips. Under 600 the row scrolls sideways.
 */
export type UpcomingFilter = "all" | "ticketed" | "watching";

export interface FilterBarProps {
  isLogbook: boolean;
  /** Year buttons shown when `isLogbook` is true. */
  yearButtons: string[];
  selectedYear: string;
  onSelectYear: (next: string) => void;
  upcomingFilter: UpcomingFilter;
  onUpcomingFilterChange: (next: UpcomingFilter) => void;
  /** Per-state counts for the upcoming chips. */
  upcomingCounts?: Record<UpcomingFilter, number>;
  selectedKind: ShowKind | null;
  onSelectKind: (next: ShowKind | null) => void;
}

const UPCOMING_CHIPS: { k: UpcomingFilter; l: string }[] = [
  { k: "all", l: "All" },
  { k: "ticketed", l: SHOW_STATE_LABELS.ticketed },
  { k: "watching", l: SHOW_STATE_LABELS.watching },
];

function chipClass(on: boolean): string {
  return `dbk-chip${on ? " dbk-chip--on" : ""}`;
}

/** "older" is the stored value; the chip reads "Older". */
function yearLabel(y: string): string {
  return y === "older" ? "Older" : y;
}

export function FilterBar({
  isLogbook,
  yearButtons,
  selectedYear,
  onSelectYear,
  upcomingFilter,
  onUpcomingFilterChange,
  upcomingCounts,
  selectedKind,
  onSelectKind,
}: FilterBarProps) {
  return (
    <div className="sl-filters" role="group" aria-label="Filter shows">
      {isLogbook ? (
        <div
          data-testid="logbook-year-filter"
          className="sl-filters__group"
          role="group"
          aria-label="Year"
        >
          {yearButtons.map((y) => {
            const on = y === selectedYear;
            return (
              <button
                key={y}
                type="button"
                aria-pressed={on}
                onClick={() => onSelectYear(y)}
                className={chipClass(on)}
              >
                {yearLabel(y)}
              </button>
            );
          })}
        </div>
      ) : (
        <div
          data-testid="upcoming-state-filter"
          className="sl-filters__group"
          role="group"
          aria-label="Ticket state"
        >
          {UPCOMING_CHIPS.map(({ k, l }) => {
            const on = upcomingFilter === k;
            const count = upcomingCounts?.[k];
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                data-testid={`upcoming-filter-${k}`}
                onClick={() => onUpcomingFilterChange(k)}
                className={chipClass(on)}
              >
                {l}
                {count !== undefined && <span className="dbk-chip__count">{count}</span>}
              </button>
            );
          })}
        </div>
      )}

      <span className="sl-filters__rule" aria-hidden="true" />

      {/* All kinds is the no-filter sentinel. */}
      <div className="sl-filters__group" role="group" aria-label="Kind">
        <button
          type="button"
          aria-pressed={selectedKind === null}
          onClick={() => onSelectKind(null)}
          className={chipClass(selectedKind === null)}
        >
          All kinds
        </button>
        {ALL_KINDS.map((k) => {
          const on = selectedKind === k;
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              onClick={() => onSelectKind(on ? null : k)}
              className={chipClass(on)}
            >
              {KIND_LABELS[k]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
