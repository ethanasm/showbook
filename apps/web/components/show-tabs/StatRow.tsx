"use client";

import Link from "next/link";
import "./show-tabs.css";

export interface StatCell {
  label: string;
  value: string;
  sub?: string;
  /**
   * Optional href — when present the cell's `value` renders as a Next.js
   * `<Link>` so screen readers + Playwright `getByRole('link')` selectors
   * still find it. Used for the venue cell so the legacy navigation
   * contract (click venue → /venues/<id>) is preserved.
   */
  href?: string;
}

interface StatRowProps {
  cells: StatCell[];
}

/**
 * Stat cards at the top of the Overview tab: a wrapping row of cards,
 * two up under 600 (handled by `.show-stat-row` in show-tabs.css).
 */
export function StatRow({ cells }: StatRowProps) {
  return (
    <div className="show-stat-row" data-testid="show-stat-row">
      {cells.map((cell) => (
        <div key={cell.label} className="show-stat-cell">
          <div className="show-stat-cell__label">{cell.label}</div>
          <div className="show-stat-cell__value">
            {cell.href ? (
              <Link href={cell.href}>
                {cell.value}
              </Link>
            ) : (
              cell.value
            )}
          </div>
          {cell.sub && <div className="show-stat-cell__sub">{cell.sub}</div>}
        </div>
      ))}
    </div>
  );
}
