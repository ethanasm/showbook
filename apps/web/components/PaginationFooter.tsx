"use client";

import { Button } from "./design-system/Button";
import "./design-system/states.css";

interface PaginationFooterProps {
  currentPage: number;
  totalPages: number;
  pageSize: number;
  totalItems: number;
  /** Used for the "Showing X to Y of N <itemLabel>" string. Pluralized as-is. */
  itemLabel: string;
  onPageChange: (next: number) => void;
  /**
   * Cap the footer's width so it stays aligned with a maxWidth-capped
   * list above it instead of stretching across the full page.
   */
  maxWidth?: number;
}

/**
 * The Datebook pager (C-Shows-Past): the range on the left, Previous and
 * Next on the right. Hidden when everything fits on one page, and placed
 * cleanly in document flow below the list (`margin-top: auto` pushes it
 * to the bottom of short flex containers) so it never overlaps list cards.
 */
export function PaginationFooter({
  currentPage,
  totalPages,
  pageSize,
  totalItems,
  itemLabel,
  onPageChange,
  maxWidth,
}: PaginationFooterProps) {
  if (totalPages <= 1) return null;

  const atStart = currentPage === 0;
  const atEnd = currentPage >= totalPages - 1;
  const start = currentPage * pageSize + 1;
  const end = Math.min((currentPage + 1) * pageSize, totalItems);

  // The pager sits below the list, so a new page has to start at its top.
  const goTo = (next: number) => {
    onPageChange(next);
    document.getElementById("main-content")?.scrollTo?.({ top: 0 });
  };

  return (
    <nav
      aria-label="Pagination"
      data-testid="pagination-footer"
      className="dbk-pager"
      style={maxWidth !== undefined ? { maxWidth } : undefined}
    >
      <span className="dbk-pager__count" aria-live="polite">
        {totalItems === 0 ? (
          `0 ${itemLabel}`
        ) : (
          <>
            <span className="dbk-pager__prefix">Showing </span>
            {start} to {end} of {totalItems} {itemLabel}
          </>
        )}
      </span>
      <span className="dbk-pager__buttons">
        <Button
          variant="soft"
          onClick={() => goTo(Math.max(0, currentPage - 1))}
          disabled={atStart}
          data-testid="pagination-prev"
        >
          Previous
        </Button>
        <Button
          variant="soft"
          onClick={() => goTo(Math.min(totalPages - 1, currentPage + 1))}
          disabled={atEnd}
          data-testid="pagination-next"
        >
          Next
        </Button>
      </span>
    </nav>
  );
}
