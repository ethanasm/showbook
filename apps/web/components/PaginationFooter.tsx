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
 * Next on the right. Pinned to the bottom of the scroll container with
 * `position: sticky` (`margin-top: auto` keeps it at the bottom when the
 * list is short); under 500 tall it scrolls with the page instead.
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
  const atStart = currentPage === 0;
  const atEnd = currentPage >= totalPages - 1;
  const start = currentPage * pageSize + 1;
  const end = Math.min((currentPage + 1) * pageSize, totalItems);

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
          onClick={() => onPageChange(Math.max(0, currentPage - 1))}
          disabled={atStart}
          data-testid="pagination-prev"
        >
          Previous
        </Button>
        <Button
          variant="soft"
          onClick={() => onPageChange(Math.min(totalPages - 1, currentPage + 1))}
          disabled={atEnd}
          data-testid="pagination-next"
        >
          Next
        </Button>
      </span>
    </nav>
  );
}
