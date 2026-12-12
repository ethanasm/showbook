"use client";

import { X } from "lucide-react";
import "./settings.css";

interface RegionChipProps {
  name: string;
  radius: number;
  active: boolean;
  onToggle: () => void;
  onRemove: () => void;
  disabled?: boolean;
}

/**
 * A region as a chip: the chip body toggles whether Discover searches the
 * region (filled ink when it does), and the cross removes it.
 */
export function RegionChip({
  name,
  radius,
  active,
  onToggle,
  onRemove,
  disabled,
}: RegionChipProps) {
  return (
    <span className={`set-region${active ? " set-region--on" : ""}`}>
      <button
        type="button"
        className="set-region__toggle"
        aria-pressed={active}
        onClick={onToggle}
        disabled={disabled}
      >
        <span className="set-region__name">{name}</span>
        <span className="set-region__radius">{radius} mi</span>
      </button>
      <button
        type="button"
        className="set-region__remove"
        onClick={onRemove}
        disabled={disabled}
        aria-label={`Remove ${name}`}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </span>
  );
}
