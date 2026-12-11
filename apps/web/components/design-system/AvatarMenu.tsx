"use client";

import "./shell.css";
import { ChevronDown, LogOut, MapPin, Music, Settings, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { signOut } from "next-auth/react";

export interface AvatarMenuProps {
  userName?: string;
  userInitials?: string;
  isAdmin?: boolean;
  /** Under 900px Venues and Artists live here, with counts, first. */
  includeBrowse?: boolean;
  counts?: Partial<Record<string, number>>;
  onSignOut?: () => void;
}

/**
 * Account menu: a disclosure button that opens a `role="menu"` panel.
 * Arrow keys, Home and End move between items; Escape closes and returns
 * focus to the trigger; Tab and outside clicks close it.
 */
export function AvatarMenu({
  userName,
  userInitials,
  isAdmin = false,
  includeBrowse = false,
  counts,
  onSignOut = () => {
    void signOut({ callbackUrl: "/signin" });
  },
}: AvatarMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const displayName = userName ?? "Account";
  const displayInitials = userInitials ?? "·";

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent | TouchEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
  }, [open]);

  function items(): HTMLElement[] {
    return Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
  }

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const list = items();
    const idx = list.indexOf(document.activeElement as HTMLElement);
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        close(true);
        break;
      case "Tab":
        close(false);
        break;
      case "ArrowDown":
        e.preventDefault();
        list[(idx + 1) % list.length]?.focus();
        break;
      case "ArrowUp":
        e.preventDefault();
        list[(idx - 1 + list.length) % list.length]?.focus();
        break;
      case "Home":
        e.preventDefault();
        list[0]?.focus();
        break;
      case "End":
        e.preventDefault();
        list[list.length - 1]?.focus();
        break;
    }
  }

  function onTriggerKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowDown" && !open) {
      e.preventDefault();
      setOpen(true);
    }
  }

  const browse = [
    { id: "venues", label: "Venues", icon: MapPin },
    { id: "artists", label: "Artists", icon: Music },
  ];

  return (
    <div className="avatar-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="avatar-menu__trigger"
        aria-label="Account menu"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid="avatar-menu-trigger"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="avatar-menu__avatar" aria-hidden="true">
          {displayInitials}
        </span>
        <ChevronDown size={16} aria-hidden="true" className="avatar-menu__chevron" />
      </button>
      {open && (
        <div
          id={menuId}
          ref={menuRef}
          className="avatar-menu__panel"
          role="menu"
          aria-label={displayName}
          data-testid="avatar-menu"
          onKeyDown={onMenuKeyDown}
        >
          <div className="avatar-menu__who" aria-hidden="true">
            {displayName}
          </div>
          {includeBrowse && (
            <>
              {browse.map((item) => {
                const count = counts?.[item.id];
                return (
                  <Link
                    key={item.id}
                    href={`/${item.id}`}
                    role="menuitem"
                    tabIndex={-1}
                    className="avatar-menu__item"
                    onClick={() => close(false)}
                  >
                    <span className="avatar-menu__item-label">
                      <item.icon size={16} aria-hidden="true" />
                      {item.label}
                    </span>
                    {count !== undefined && (
                      <span className="avatar-menu__count">{count}</span>
                    )}
                  </Link>
                );
              })}
              <hr className="avatar-menu__rule" />
            </>
          )}
          <Link
            href="/preferences"
            role="menuitem"
            tabIndex={-1}
            className="avatar-menu__item"
            onClick={() => close(false)}
          >
            <span className="avatar-menu__item-label">
              <Settings size={16} aria-hidden="true" />
              Preferences
            </span>
          </Link>
          {isAdmin && (
            <Link
              href="/admin"
              role="menuitem"
              tabIndex={-1}
              className="avatar-menu__item"
              onClick={() => close(false)}
            >
              <span className="avatar-menu__item-label">
                <ShieldCheck size={16} aria-hidden="true" />
                Admin
              </span>
            </Link>
          )}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="avatar-menu__item"
            onClick={() => {
              close(false);
              onSignOut();
            }}
          >
            <span className="avatar-menu__item-label">
              <LogOut size={16} aria-hidden="true" />
              Sign out
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
