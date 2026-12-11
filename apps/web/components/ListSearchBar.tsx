"use client";

import { Search, X } from "lucide-react";
import "./design-system/states.css";

/**
 * Pinned, controlled search input used at the top of the Shows and
 * Discover lists. Purely presentational — the owning page holds the
 * query state and applies `matchesSearchQuery` to its list. Filtering
 * is client-side and instant (no debounce needed for in-memory lists).
 *
 * A Datebook search pill inside a `position: sticky` band, so it stays
 * put if the surrounding region scrolls (the whole-page scroll under
 * 900). Under 500 tall the band stops being sticky.
 */
export function ListSearchBar({
  value,
  onChange,
  placeholder,
  testId,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  /** Accepted for older call sites; padding now follows `--page-pad-x`. */
  isMobile?: boolean;
  testId?: string;
}) {
  return (
    <div className="dbk-listsearch">
      <label className="dbk-listsearch__field">
        <Search size={20} aria-hidden="true" />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && value.length > 0) {
              e.preventDefault();
              onChange("");
            }
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          data-testid={testId}
          className="dbk-listsearch__input"
        />
        {value.length > 0 && (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label="Clear search"
            data-testid={testId ? `${testId}-clear` : undefined}
            className="dbk-listsearch__clear"
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </label>
    </div>
  );
}
