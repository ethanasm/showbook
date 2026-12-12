import type { KeyboardEvent } from "react";

/** `.dbk-pop` width in datebook.css. Viewport clamps use it. */
export const MENU_WIDTH = 220;
/** `.dbk-pop__item` min-height: 40, or 44 under 900 wide or on touch. */
export const MENU_ITEM_H = 40;
export const MENU_ITEM_H_TOUCH = 44;
const TOUCH_ITEMS_QUERY = "(max-width: 899px), (pointer: coarse)";

/** The height a menu item renders at right now, for viewport clamps. */
export function menuItemHeight(): number {
  if (typeof window === "undefined" || !window.matchMedia) return MENU_ITEM_H_TOUCH;
  return window.matchMedia(TOUCH_ITEMS_QUERY).matches ? MENU_ITEM_H_TOUCH : MENU_ITEM_H;
}

/** The enabled `role="menuitem"` elements inside a menu, in DOM order. */
export function menuItems(root: HTMLElement | null | undefined): HTMLElement[] {
  return Array.from(
    root?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
  ).filter((el) => !(el as HTMLButtonElement).disabled);
}

/**
 * Roving focus for a `role="menu"`: ArrowDown and ArrowUp wrap, Home and
 * End jump. Shared by RowMenu, ContextMenu and AvatarMenu so the three
 * menus move focus the same way. Returns true when it handled the key.
 */
export function moveMenuFocus(
  e: KeyboardEvent<HTMLElement>,
  root: HTMLElement | null | undefined,
): boolean {
  const list = menuItems(root);
  if (list.length === 0) return false;
  const idx = list.indexOf(document.activeElement as HTMLElement);
  let next: number;
  switch (e.key) {
    case "ArrowDown":
      next = idx + 1;
      break;
    case "ArrowUp":
      next = idx < 0 ? list.length - 1 : idx - 1;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = list.length - 1;
      break;
    default:
      return false;
  }
  e.preventDefault();
  // No scroll: the menus close on any scroll.
  list[(next + list.length) % list.length]?.focus({ preventScroll: true });
  return true;
}
