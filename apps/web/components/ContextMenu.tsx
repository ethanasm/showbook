"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  MENU_WIDTH,
  menuItemHeight,
  menuItems,
  moveMenuFocus,
} from "./design-system/menu-keys";
import "./design-system/datebook.css";
import "./design-system/states.css";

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

const SEPARATOR_H = 9;
const EDGE = 8;

/**
 * Right-click menu at the cursor, in the same `.dbk-pop` popover RowMenu
 * uses. Focus moves to the first item on open and back to whatever had it
 * on close; arrow keys, Home and End move between items; Escape, Tab, an
 * outside press, any scroll and a resize close it.
 */
export function ContextMenu({ items, position, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  // Captured on the first render, before the menu steals focus.
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document === "undefined"
      ? null
      : (document.activeElement as HTMLElement | null),
  );

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const menu = ref.current;
    menuItems(menu)[0]?.focus({ preventScroll: true });
    return () => {
      // Hand focus back only if it was inside the menu when it closed, so
      // an outside click keeps focus where the user put it.
      const active = document.activeElement;
      if (!active || active === document.body || menu?.contains(active)) {
        if (opener && opener !== document.body && opener.isConnected) {
          opener.focus({ preventScroll: true });
        }
      }
    };
  }, [opener]);

  useEffect(() => {
    function handleKey(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") onCloseRef.current();
    }
    function handleMouseDown(e: MouseEvent | TouchEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onCloseRef.current();
    }
    // Close on any ancestor scroll so the fixed-position menu doesn't end
    // up detached from the row that opened it.
    function handleScroll() {
      onCloseRef.current();
    }
    document.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("touchstart", handleMouseDown);
    document.addEventListener("scroll", handleScroll, true);
    // Its fixed spot was clamped to the old viewport: close rather than
    // hang off the edge after a resize.
    window.addEventListener("resize", handleScroll);
    return () => {
      window.removeEventListener("resize", handleScroll);
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("touchstart", handleMouseDown);
      document.removeEventListener("scroll", handleScroll, true);
    };
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Tab") {
      e.preventDefault();
      onCloseRef.current();
      return;
    }
    moveMenuFocus(e, ref.current);
  }

  // Clamp to the viewport so the menu never opens off an edge.
  const separators = items.filter((it) => it.separator).length;
  const approxH = (items.length - separators) * menuItemHeight() + separators * SEPARATOR_H + 12;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  const left = Math.max(EDGE, Math.min(position.x, vw - MENU_WIDTH - EDGE));
  const top = Math.max(EDGE, Math.min(position.y, vh - approxH - EDGE));

  return (
    <div
      ref={ref}
      role="menu"
      data-testid="context-menu"
      className="dbk-pop dbk-float dbk-pop--context dbk-ctx"
      style={{ left, top }}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        // Focus moved to something outside the menu: close it. A blur to
        // nothing (Safari, on a click inside) is left to the click and the
        // outside-press handler.
        const next = e.relatedTarget as Node | null;
        if (next && !ref.current?.contains(next)) onCloseRef.current();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, i) => {
        if (item.separator) {
          return <div key={i} role="separator" className="dbk-ctx__sep" />;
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
            <span className="dbk-ctx__label">
              {item.icon && (
                <span className="dbk-ctx__icon" aria-hidden="true">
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
