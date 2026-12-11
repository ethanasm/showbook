"use client";

import type { ReactNode } from "react";
import "./datebook.css";

export interface ChipProps {
  selected: boolean;
  count?: number;
  onClick: () => void;
  children: ReactNode;
}

export function Chip({ selected, count, onClick, children }: ChipProps) {
  return (
    <button
      type="button"
      className={`dbk-chip${selected ? " dbk-chip--on" : ""}`}
      aria-pressed={selected}
      onClick={onClick}
    >
      {children}
      {count !== undefined && <span className="dbk-chip__count">{count}</span>}
    </button>
  );
}
