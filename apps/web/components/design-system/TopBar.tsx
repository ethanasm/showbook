"use client";

import "./design-system.css";
import "./shell.css";
import { Plus, Search } from "lucide-react";
import Link from "next/link";
import { AvatarMenu } from "./AvatarMenu";
import { NAV_ITEMS } from "./nav-items";
import { ShowbookMark } from "./ShowbookMark";
import { useWidthClass } from "@/lib/useWidthClass";

export interface TopBarProps {
  active?: string;
  counts?: Partial<Record<string, number>>;
  onSearchClick?: () => void;
  userName?: string;
  userInitials?: string;
  /** Items flagged admin-only in the avatar menu are hidden unless true. */
  isAdmin?: boolean;
}

/**
 * The app header. One element serves every width; CSS decides what shows:
 *  - 900 and up: wordmark, six links, search, Add, avatar menu. Counts
 *    appear from 1200; between 900 and 1199 search and Add are icon
 *    buttons.
 *  - 600 to 899: wordmark, search field, avatar menu (bottom bar carries
 *    navigation).
 *  - under 600: mark, search icon, avatar menu.
 */
export function TopBar({
  active = "home",
  counts,
  onSearchClick,
  userName,
  userInitials,
  isAdmin = false,
}: TopBarProps) {
  const widthClass = useWidthClass();
  const includeBrowse = widthClass === "compact" || widthClass === "medium";

  return (
    <header className="topbar">
      <Link href="/home" className="topbar__brand" aria-label="Showbook home">
        <ShowbookMark size={22} className="topbar__mark" />
        <span className="topbar__wordmark">showbook</span>
      </Link>

      <nav className="topbar__nav" aria-label="Primary">
        {NAV_ITEMS.map((item) => {
          const count = counts?.[item.id];
          const isActive = active === item.id;
          return (
            <Link
              key={item.id}
              href={`/${item.id}`}
              className={`topbar__link${isActive ? " topbar__link--active" : ""}`}
              aria-current={isActive ? "page" : undefined}
            >
              {item.label}
              {count !== undefined && (
                <span className="topbar__count">{count}</span>
              )}
            </Link>
          );
        })}
      </nav>

      <span className="topbar__spacer" />

      <button
        type="button"
        className="topbar__search"
        aria-label="Search"
        data-testid="global-search-trigger"
        onClick={onSearchClick}
      >
        <Search size={18} aria-hidden="true" />
        <span className="topbar__search-text">Search</span>
        <kbd className="topbar__search-kbd">&#8984;K</kbd>
      </button>

      <Link href="/add" className="topbar__add" title="Add a show">
        <Plus size={18} strokeWidth={2.4} aria-hidden="true" />
        <span className="topbar__add-text">Add a show</span>
      </Link>

      <AvatarMenu
        userName={userName}
        userInitials={userInitials}
        isAdmin={isAdmin}
        includeBrowse={includeBrowse}
        counts={counts}
      />
    </header>
  );
}
