import type { KeyboardEvent } from "react";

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
  list[(next + list.length) % list.length]?.focus();
  return true;
}
