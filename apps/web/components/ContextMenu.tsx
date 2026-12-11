"use client";

import { useEffect, useRef } from "react";
import "./design-system/datebook.css";

export interface ContextMenuItem {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  separator?: boolean;
}

interface ContextMenuProps {
  items: ContextMenuItem[];
  position: { x: number; y: number };
  onClose: () => void;
}

export function ContextMenu({ items, position, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    function handleMouseDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    function handleScroll() {
      onClose();
    }
    document.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handleMouseDown);
    // Close on any ancestor scroll so the fixed-position menu doesn't end
    // up detached from the row that opened it.
    document.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  // Clamp to viewport edges
  const MENU_WIDTH = 192;
  const APPROX_ITEM_H = 36;
  const visibleItems = items.filter((it) => !it.separator);
  const approxH = visibleItems.length * APPROX_ITEM_H + items.filter((it) => it.separator).length * 9;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;

  const left = Math.min(position.x, vw - MENU_WIDTH - 8);
  const top = Math.min(position.y, vh - approxH - 8);

  return (
    <div
      ref={ref}
      role="menu"
      data-testid="context-menu"
      className="dbk-pop dbk-float dbk-pop--context"
      style={{ left, top, zIndex: 9999, minWidth: MENU_WIDTH }}
    >
      {items.map((item, i) => {
        if (item.separator) {
          return (
            <div
              key={i}
              role="separator"
              style={{ height: 1, background: "var(--rule)", margin: "4px 0" }}
            />
          );
        }
        return (
          <button
            key={i}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={`dbk-pop__item${item.danger ? " dbk-pop__item--danger" : ""}`}
            onClick={() => {
              if (!item.disabled) {
                item.onClick();
                onClose();
              }
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              {item.icon && (
                <span style={{ display: "inline-flex", flexShrink: 0 }}>
                  {item.icon}
                </span>
              )}
              {item.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
