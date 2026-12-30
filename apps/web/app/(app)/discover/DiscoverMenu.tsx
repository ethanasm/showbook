"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { MoreHorizontal } from "lucide-react";
import { menuItems, moveMenuFocus } from "@/components/design-system/menu-keys";
import "@/components/design-system/shell.css";

export interface DiscoverMenuItem {
  label: string;
  icon: ReactNode;
  count?: number;
  disabled?: boolean;
  onSelect: () => void;
}

/**
 * The page's actions on a phone-width window, behind one button beside the
 * title: Following, the music imports and Refresh. Wider windows show them
 * as buttons.
 */
export function DiscoverMenu({
  items,
  triggerRef,
}: {
  items: DiscoverMenuItem[];
  /** The page hands focus back here when the Following sheet closes. */
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    menuItems(menuRef.current)[0]?.focus();
    const onPress = (e: Event) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPress);
    document.addEventListener("touchstart", onPress);
    return () => {
      document.removeEventListener("mousedown", onPress);
      document.removeEventListener("touchstart", onPress);
    };
  }, [open]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    } else {
      moveMenuFocus(e, menuRef.current);
    }
  }

  return (
    <div className="avatar-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="dbk-chip discover-header__more"
        aria-label="Discover options"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid="discover-menu-trigger"
        onClick={() => setOpen((o) => !o)}
      >
        <MoreHorizontal aria-hidden="true" className="discover-header__icon" />
      </button>
      {open && (
        <div
          id={menuId}
          ref={menuRef}
          role="menu"
          aria-label="Discover options"
          className="avatar-menu__panel"
          data-testid="discover-menu"
          onKeyDown={onKeyDown}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled}
              className="avatar-menu__item"
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              <span className="avatar-menu__item-label">
                {item.icon}
                {item.label}
              </span>
              {item.count !== undefined && (
                <span className="avatar-menu__count">{item.count}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
