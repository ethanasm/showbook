"use client";

import type { ReactNode } from "react";
import "./show-tabs.css";

interface SectionFrameProps {
  title: string;
  count?: number;
  action?: { label: string; onClick: () => void };
  /** Drops the card surface: the section sits on the page background. */
  bare?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * Section wrapper used inside every tab body: a Datebook card with a
 * title, an optional count and an optional action on the right.
 */
export function SectionFrame({
  title,
  count,
  action,
  bare = false,
  className,
  children,
}: SectionFrameProps) {
  return (
    <section
      className={["show-section", bare ? "show-section--bare" : "", className]
        .filter(Boolean)
        .join(" ")}
      data-testid={`show-section-${title.toLowerCase().replace(/\s+/g, "-")}`}
    >
      <header className="show-section__header">
        <h2 className="show-section__title">
          {title}
          {count !== undefined && (
            <>
              <span className="sr-only">, </span>
              <span className="show-section__count">{count}</span>
            </>
          )}
        </h2>
        {action && (
          <button
            type="button"
            className="show-section__action"
            onClick={action.onClick}
          >
            {action.label}
          </button>
        )}
      </header>
      {children}
    </section>
  );
}
