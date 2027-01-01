"use client";

import Link from "next/link";
import { ArrowDown, ArrowUp, Check, ChevronLeft, Plus, Search } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Card } from "@/components/design-system/Card";
import { RemoteImage } from "@/components/design-system/RemoteImage";
import type { PhotoCredit as Credit } from "@showbook/shared";
import { PhotoCredit } from "./PhotoCredit";
import type { SortConfig } from "@/components/SortHeader";
import "./catalog.css";

/* ── Page head ── */

export function CatalogHead({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <header>
      <p className="cat-head__eyebrow">{eyebrow}</p>
      <h1 className="cat-head__title">{title}</h1>
    </header>
  );
}

/* ── Search field ── */

export function CatalogSearch({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (next: string) => void;
  /** Both the placeholder and the accessible name. */
  label: string;
}) {
  return (
    <label className="cat-search">
      <Search size={20} aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={label}
        aria-label={label}
      />
    </label>
  );
}

/* ── Sorting ── */

/**
 * One sort control. A chip below 1200 wide, plain header text in the
 * table head from 1200. Keeps the `sort-header-{field}` test id and the
 * `data-sort-active` direction the old `SortHeader` carried.
 */
export function SortButton<T extends string>({
  field,
  label,
  sort,
  onToggle,
}: {
  field: T;
  label: string;
  sort: SortConfig<T>;
  onToggle: (field: T) => void;
}) {
  const active = sort.field === field;
  const Arrow = sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      className="cat-sort"
      onClick={() => onToggle(field)}
      data-testid={`sort-header-${field}`}
      data-sort-active={active ? sort.dir : undefined}
    >
      {label}
      {active && (
        <>
          <Arrow aria-hidden="true" />
          <span className="cat-sr">
            , sorted {sort.dir === "asc" ? "ascending" : "descending"}
          </span>
        </>
      )}
    </button>
  );
}

/** Space kept between the active chip and the strip's edge (its padding). */
const SORTBAR_EDGE = 16;

/**
 * The sort chips shown under 1200 wide, where there is no table head. On a
 * phone they scroll sideways, and the strip keeps the active one in view.
 */
export function SortBar<T extends string>({
  fields,
  sort,
  onToggle,
}: {
  fields: Array<[T, string]>;
  sort: SortConfig<T>;
  onToggle: (field: T) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Scrolls no further than it has to, so a chip that is already in view stays
  // under the finger for a second tap. Only the strip moves, never the page
  // (scrollIntoView would move both). Sizes also change with the font, the text
  // size and the window, hence the observer, which fires once to begin with.
  useEffect(() => {
    const bar = ref.current;
    const active = bar?.querySelector<HTMLElement>("[data-sort-active]");
    if (!bar || !active) return;
    const observer = new ResizeObserver(() => {
      const strip = bar.getBoundingClientRect();
      const chip = active.getBoundingClientRect();
      const right = chip.right - (strip.right - SORTBAR_EDGE);
      const left = chip.left - (strip.left + SORTBAR_EDGE);
      if (left < 0) bar.scrollLeft += left;
      else if (right > 0) bar.scrollLeft += Math.min(right, left);
    });
    observer.observe(bar);
    observer.observe(active);
    return () => observer.disconnect();
  }, [sort.field, sort.dir]);

  return (
    <div ref={ref} className="cat-sortbar" role="group" aria-label="Sort by">
      <span className="cat-sortbar__label" aria-hidden="true">
        Sort
      </span>
      {fields.map(([field, label]) => (
        <SortButton key={field} field={field} label={label} sort={sort} onToggle={onToggle} />
      ))}
    </div>
  );
}

/* ── Photo ── */

export function CatalogPhoto({
  src,
  name,
  kind,
  round,
  hero,
  alt = "",
  credit,
  onLoaded,
}: {
  src: string | null;
  name: string;
  kind: "venue" | "artists";
  round?: boolean;
  hero?: boolean;
  alt?: string;
  /** Printed under the photo while the photo shows. */
  credit?: Credit | null;
  onLoaded?: () => void;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const cls = ["cat-photo", round && "cat-photo--round", hero && "cat-photo--hero"]
    .filter(Boolean)
    .join(" ");
  const photo = (
    <span className={cls}>
      <RemoteImage
        src={src}
        alt={alt}
        kind={kind}
        name={name}
        aspect="square"
        size={hero ? "card" : "thumb"}
        priority={hero}
        onFailed={() => setFailedSrc(src)}
        onLoaded={onLoaded}
      />
    </span>
  );
  if (credit === undefined) return photo;
  // The wrapper stays when the credit comes or goes: changing it would mount
  // the photo again, and every request for a venue photo costs money.
  return (
    <figure className="cat-figure">
      {photo}
      {credit && src && failedSrc !== src && <PhotoCredit credit={credit} />}
    </figure>
  );
}

/* ── Inline rename for a list row ── */

export function RowRename({
  initial,
  label,
  maxLength,
  onCommit,
  onCancel,
}: {
  initial: string;
  label: string;
  maxLength?: number;
  /** Called with the trimmed name, only when it changed and is not empty. */
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  function finish(save: boolean, fromKey = false) {
    if (done.current) return;
    done.current = true;
    // After Enter or Escape the input unmounts; hand focus to the row's
    // link that replaces it rather than dropping it to <body>. A blur
    // already moved focus somewhere, so it is left alone.
    const row = fromKey ? ref.current?.closest<HTMLElement>(".cat-row") : null;
    const name = draft.trim();
    if (save && name && name !== initial) onCommit(name);
    else onCancel();
    if (row) {
      setTimeout(() => row.querySelector<HTMLElement>("a[href]")?.focus(), 0);
    }
  }

  return (
    <input
      ref={ref}
      type="text"
      className="cat-rename"
      aria-label={label}
      value={draft}
      maxLength={maxLength}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(true, true);
        if (e.key === "Escape") {
          e.stopPropagation();
          finish(false, true);
        }
      }}
      onBlur={() => finish(true)}
    />
  );
}

/* ── Follow toggle on a list row ── */

export function FollowPill({
  name,
  isFollowed,
  pending,
  onToggle,
  testId,
}: {
  name: string;
  isFollowed: boolean;
  pending?: boolean;
  onToggle: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className="cat-follow"
      // Starts with the visible label (label-in-name), then says whom. Not a
      // visually hidden span: its text would run past the row's right edge.
      aria-label={`${isFollowed ? "Following" : "Follow"} ${name}`}
      // Exposes it as a toggle, so "Following, pressed" reads as a state
      // that activating turns off.
      aria-pressed={isFollowed}
      data-testid={testId}
      disabled={pending}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
    >
      {isFollowed ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
      {isFollowed ? "Following" : "Follow"}
    </button>
  );
}

/* ── Detail page pieces ── */

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="cat-back">
      <ChevronLeft aria-hidden="true" />
      {children}
    </Link>
  );
}

export function StatCards({
  stats,
}: {
  stats: Array<{ label: string; value: ReactNode; upcoming?: boolean }>;
}) {
  return (
    <div className="cat-stats">
      {stats.map((s) => (
        <Card key={s.label} className="cat-stat">
          <div className="cat-stat__label">{s.label}</div>
          <div className={`cat-stat__value${s.upcoming ? " cat-stat__value--up" : ""}`}>
            {s.value}
          </div>
        </Card>
      ))}
    </div>
  );
}

export function DetailSection({
  title,
  count,
  note,
  testId,
  children,
}: {
  title: string;
  count?: number;
  note?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section className="cat-section" data-testid={testId}>
      <div className="cat-section__head">
        <h2 className="cat-section__title">
          {title}
          {count !== undefined && (
            <>
              {" "}
              <span className="cat-section__count">{count}</span>
            </>
          )}
        </h2>
        {note && <span className="cat-section__note">{note}</span>}
      </div>
      {children}
    </section>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <div className="cat-empty">{children}</div>;
}

/**
 * Shows the first `limit` children and a "Show all N" toggle for the rest.
 */
export function Truncated<T>({
  items,
  limit,
  render,
  moreLabel,
}: {
  items: T[];
  limit: number;
  render: (item: T) => ReactNode;
  moreLabel: (total: number) => string;
}) {
  const [all, setAll] = useState(false);
  const visible = all ? items : items.slice(0, limit);
  return (
    <>
      {visible.map(render)}
      {items.length > limit && (
        <button
          type="button"
          className="cat-more"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          {all ? "Show fewer" : moreLabel(items.length)}
        </button>
      )}
    </>
  );
}
