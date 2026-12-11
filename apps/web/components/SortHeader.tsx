"use client";

import { ArrowUp, ArrowDown } from "lucide-react";
import "./design-system/states.css";

export interface SortConfig<T extends string> {
  field: T;
  dir: "asc" | "desc";
}

/**
 * A column heading that sorts its list. The active column reads in ink
 * with an arrow; the others read in `--muted` (body contrast, not
 * `--faint`). Screen readers hear the current direction.
 */
export function SortHeader<T extends string>({
  field,
  label,
  sort,
  onToggle,
  align,
}: {
  field: T;
  label: string;
  sort: SortConfig<T>;
  onToggle: (field: T) => void;
  align?: "right" | "center";
}) {
  const active = sort.field === field;
  const Arrow = sort.dir === "asc" ? ArrowUp : ArrowDown;
  const cls = [
    "dbk-sorth",
    active ? "dbk-sorth--active" : "",
    align ? `dbk-sorth--${align}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type="button"
      onClick={() => onToggle(field)}
      data-testid={`sort-header-${field}`}
      data-sort-active={active ? sort.dir : undefined}
      className={cls}
    >
      <span>{label}</span>
      <span className="dbk-sorth__arrow" aria-hidden="true">
        {active ? <Arrow size={12} strokeWidth={2.4} /> : null}
      </span>
      {active && (
        <span className="sr-only">
          {sort.dir === "asc" ? ", sorted ascending" : ", sorted descending"}
        </span>
      )}
    </button>
  );
}
