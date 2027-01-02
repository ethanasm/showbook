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
import {
  MENU_WIDTH,
  menuItemHeight,
  menuItems,
  moveMenuFocus,
} from "./menu-keys";
import "./datebook.css";

export interface RowMenuItem {
  label: string;
  hint?: string;
  href?: string;
  onSelect?: () => void;
  danger?: boolean;
  /** Shown but not choosable. */
  disabled?: boolean;
}

export interface RowMenuProps {
  /** Names the row. The touch button is "More actions for {label}". */
  label: string;
  items: RowMenuItem[];
  /**
   * Leaves the row as it is: no hover strip and no touch button. The menu
   * opens from right-click, the context-menu key and ArrowDown only, for
   * rows whose actions are one tap away on the page they open.
   */
  quiet?: boolean;
  /** No menu at all, for a width where the row opens its own. The row stays mounted when this changes. */
  off?: boolean;
  /** The row. The menu opens from hover, focus, right-click and the context-menu key. */
  children?: ReactNode;
}

const POINTER_QUERY = "(hover: hover) and (pointer: fine)";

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
export function RowMenu({ label, items, quiet = false, off = false, children }: RowMenuProps) {
  const hoverCapable = useHoverCapable();
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [context, setContext] = useState<Anchor>(null);
  // Opened from the row with ArrowDown: shown at once and focused.
  const [keyboard, setKeyboard] = useState(false);
  const [sheet, setSheet] = useState(false);

  const popoverOpen =
    hoverCapable &&
    !off &&
    ((!quiet && (hovered || focused)) || keyboard || context !== null);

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
    setKeyboard(false);
    setSheet(false);
  }

  // A turned tablet swaps the row's own controls too, so whatever had the
  // focus may be gone once it has switched.
  const [wasOff, setWasOff] = useState(off);
  const [held, setHeld] = useState(false);
  if (wasOff !== off) {
    setWasOff(off);
    setHeld(rootRef.current?.contains(document.activeElement) ?? false);
  }
  useEffect(() => {
    if (held && document.activeElement === document.body) rowTarget()?.focus({ preventScroll: true });
  }, [off, held]);

  // Switched off with something open: it doesn't come back by itself later.
  useEffect(() => {
    if (!off) return;
    setContext(null);
    setKeyboard(false);
    setSheet(false);
  }, [off]);

  // The row target announces its menu. Menu items stay out of the Tab
  // order (tabIndex -1), so ArrowDown, the context-menu key or Shift+F10
  // on the row is the keyboard way in.
  useEffect(() => {
    const target = rowTarget();
    if (!target || !hoverCapable || off) return;
    target.setAttribute("aria-haspopup", "menu");
    target.setAttribute("aria-expanded", String(popoverOpen));
    return () => {
      target.removeAttribute("aria-haspopup");
      target.removeAttribute("aria-expanded");
    };
  }, [hoverCapable, off, popoverOpen]);

  // A right-click menu is dismissed by an outside press, any scroll, or a
  // resize (its fixed spot was clamped to the old viewport).
  useEffect(() => {
    if (!context) return;
    const onDown = (e: Event) => {
      if (!rootRef.current?.contains(e.target as Node)) closeAll();
    };
    const onScroll = () => closeAll();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [context]);

  useEffect(() => {
    if (context || keyboard) menuItems(menuRef.current)[0]?.focus();
  }, [context, keyboard]);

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
    if (e.key === "ArrowDown" && hoverCapable && e.target === rowTarget()) {
      e.preventDefault();
      setKeyboard(true);
      // Already open from an earlier ArrowDown: the effect won't re-run.
      menuItems(menuRef.current)[0]?.focus();
      return;
    }
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      openAtRow();
    }
  }

  function onBlur(e: FocusEvent<HTMLDivElement>) {
    if (!rootRef.current?.contains(e.relatedTarget as Node | null)) {
      // Focus left the row and its menu (Tab out of a keyboard-opened
      // right-click menu, say): close it all, the fixed menu included.
      setFocused(false);
      setKeyboard(false);
      // Only when focus landed on something else: Safari blurs to nothing
      // on a click inside the menu, and the outside-press handler covers
      // real outside clicks.
      if (e.relatedTarget) setContext(null);
    }
  }

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    moveMenuFocus(e, menuRef.current);
  }

  function select(item: RowMenuItem) {
    if (item.disabled) return;
    closeAll();
    item.onSelect?.();
  }

  /** `inPopover`: items leave the Tab order and are reached by arrow keys. */
  function renderItems(inPopover: boolean) {
    const tabIndex = inPopover ? -1 : undefined;
    return items.map((item) => {
      const cls = `dbk-pop__item${item.danger ? " dbk-pop__item--danger" : ""}`;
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
          tabIndex={tabIndex}
          aria-disabled={item.disabled || undefined}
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
          tabIndex={tabIndex}
          disabled={item.disabled}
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
      left: Math.max(8, Math.min(context.x, vw - MENU_WIDTH - 8)),
      top: Math.max(8, Math.min(context.y, vh - items.length * menuItemHeight() - 20)),
    };
  }

  return (
    <div
      ref={rootRef}
      className={`dbk-rm${hoverCapable || quiet || off ? "" : " dbk-rm--more"}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={(e) => {
        // Keyboard focus only: a mouse click that focuses the row must not
        // keep the popover open after the pointer leaves.
        if (e.target.matches(":focus-visible")) setFocused(true);
      }}
      onBlur={onBlur}
      onContextMenu={off ? undefined : onContextMenu}
      onKeyDown={off ? undefined : onRootKeyDown}
    >
      {children}
      {popoverOpen && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for ${label}`}
          data-testid="context-menu"
          className={`dbk-pop dbk-float ${context ? "dbk-pop--context" : `dbk-pop--hover${keyboard ? " dbk-pop--now" : ""}`}`}
          style={popoverStyle}
          onKeyDown={onMenuKeyDown}
        >
          {renderItems(true)}
        </div>
      )}
      {!hoverCapable && !quiet && !off && (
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
      {sheet && !off && (
        <Modal title={label} onClose={() => setSheet(false)} returnTo={rowTarget}>
          <div role="menu" aria-label={`Actions for ${label}`} className="dbk-sheet-list">
            {renderItems(false)}
          </div>
        </Modal>
      )}
    </div>
  );
}
