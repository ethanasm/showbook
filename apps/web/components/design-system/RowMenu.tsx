"use client";

import Link from "next/link";
import { MoreHorizontal } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Modal } from "./Modal";
import "./datebook.css";

export interface RowMenuItem {
  label: string;
  hint?: string;
  href?: string;
  onSelect?: () => void;
  danger?: boolean;
}

export interface RowMenuProps {
  /** Names the row. The touch button is "More actions for {label}". */
  label: string;
  items: RowMenuItem[];
  /** The row. The menu opens from hover, focus, right-click and the context-menu key. */
  children?: ReactNode;
}

const POINTER_QUERY = "(hover: hover) and (pointer: fine)";
const MENU_W = 220;
const ITEM_H = 40;

/** True on devices whose primary input hovers and points finely. */
function useHoverCapable(): boolean {
  const [capable, setCapable] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(POINTER_QUERY);
    const sync = () => setCapable(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);
  return capable;
}

type Anchor = { x: number; y: number } | null;

/**
 * Secondary row actions as a text menu. With a mouse it is a popover on
 * hover and focus-within, or at the cursor on right-click. On touch it is
 * a "More actions" button that opens a sheet.
 */
export function RowMenu({ label, items, children }: RowMenuProps) {
  const hoverCapable = useHoverCapable();
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [context, setContext] = useState<Anchor>(null);
  const [sheet, setSheet] = useState(false);

  const popoverOpen = hoverCapable && (hovered || focused || context !== null);

  /** The row's own focus target, outside the menu and the More button. */
  function rowTarget(): HTMLElement | null {
    const all = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button, [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    );
    return (
      all.find(
        (el) =>
          !menuRef.current?.contains(el) &&
          !el.classList.contains("dbk-rm__more"),
      ) ?? null
    );
  }

  function closeAll() {
    // Focus inside the menu would be lost when it unmounts; hand it back.
    if (menuRef.current?.contains(document.activeElement)) {
      rowTarget()?.focus({ preventScroll: true });
    }
    setHovered(false);
    setFocused(false);
    setContext(null);
    setSheet(false);
  }

  // A right-click menu is dismissed by an outside press or any scroll.
  useEffect(() => {
    if (!context) return;
    const onDown = (e: Event) => {
      if (!rootRef.current?.contains(e.target as Node)) closeAll();
    };
    const onScroll = () => closeAll();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [context]);

  useEffect(() => {
    if (context) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [context]);

  function openAt(x: number, y: number) {
    if (hoverCapable) setContext({ x, y });
    else setSheet(true);
  }

  /** Opens at the row itself, for events that carry no pointer position. */
  function openAtRow() {
    const r = rootRef.current?.getBoundingClientRect();
    openAt((r?.left ?? 0) + 24, (r?.top ?? 0) + (r?.height ?? 0) / 2);
  }

  function onContextMenu(e: MouseEvent<HTMLDivElement>) {
    if (menuRef.current?.contains(e.target as Node)) return;
    e.preventDefault();
    // A synthetic `contextmenu` (a plain Event) has no clientX/clientY;
    // NaN offsets would drop the fixed menu at its in-flow spot, which
    // can be off-screen. A keyboard-raised one can report (0, 0), which
    // would pin it to the viewport corner. Both open at the row instead.
    const hasPoint =
      Number.isFinite(e.clientX) &&
      Number.isFinite(e.clientY) &&
      !(e.clientX === 0 && e.clientY === 0);
    if (hasPoint) {
      openAt(e.clientX, e.clientY);
    } else {
      openAtRow();
    }
  }

  function onRootKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // WCAG 1.4.13: Escape dismisses the popover from the row too. It stays
    // dismissed until the pointer or focus leaves and comes back.
    if (e.key === "Escape" && popoverOpen) {
      e.preventDefault();
      closeAll();
      return;
    }
    if (menuRef.current?.contains(e.target as Node)) return;
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      openAtRow();
    }
  }

  function onBlur(e: FocusEvent<HTMLDivElement>) {
    if (!rootRef.current?.contains(e.relatedTarget as Node | null)) setFocused(false);
  }

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const list = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    const idx = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    switch (e.key) {
      case "ArrowDown":
        go(idx + 1);
        break;
      case "ArrowUp":
        go(idx - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(list.length - 1);
        break;
    }
  }

  function select(item: RowMenuItem) {
    closeAll();
    item.onSelect?.();
  }

  function renderItems(extraClass?: string) {
    return items.map((item) => {
      const cls = `dbk-pop__item${item.danger ? " dbk-pop__item--danger" : ""}${extraClass ? ` ${extraClass}` : ""}`;
      const content = (
        <>
          {item.label}
          {item.hint && <span className="dbk-pop__hint">{item.hint}</span>}
        </>
      );
      return item.href ? (
        <Link
          key={item.label}
          href={item.href}
          role="menuitem"
          className={cls}
          onClick={() => select(item)}
        >
          {content}
        </Link>
      ) : (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className={cls}
          onClick={() => select(item)}
        >
          {content}
        </button>
      );
    });
  }

  let popoverStyle: React.CSSProperties | undefined;
  if (context) {
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    popoverStyle = {
      left: Math.max(8, Math.min(context.x, vw - MENU_W - 8)),
      top: Math.max(8, Math.min(context.y, vh - items.length * ITEM_H - 20)),
    };
  }

  return (
    <div
      ref={rootRef}
      className={`dbk-rm${hoverCapable ? "" : " dbk-rm--more"}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={onBlur}
      onContextMenu={onContextMenu}
      onKeyDown={onRootKeyDown}
    >
      {children}
      {popoverOpen && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for ${label}`}
          data-testid="context-menu"
          className={`dbk-pop dbk-float ${context ? "dbk-pop--context" : "dbk-pop--hover"}`}
          style={popoverStyle}
          onKeyDown={onMenuKeyDown}
        >
          {renderItems()}
        </div>
      )}
      {!hoverCapable && (
        <button
          ref={moreRef}
          type="button"
          className="dbk-rm__more"
          aria-label={`More actions for ${label}`}
          aria-haspopup="dialog"
          onClick={(e) => {
            e.stopPropagation();
            setSheet(true);
          }}
        >
          <MoreHorizontal size={20} aria-hidden="true" />
        </button>
      )}
      {sheet && (
        <Modal title={label} onClose={() => setSheet(false)}>
          <div role="menu" aria-label={`Actions for ${label}`} className="dbk-sheet-list">
            {renderItems()}
          </div>
        </Modal>
      )}
    </div>
  );
}
