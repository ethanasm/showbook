"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ChevronDown, Plus, Search, X } from "lucide-react";
import {
  FACET_COPY,
  facetChipLabel,
  matchesSearchQuery,
  toggleFacetId,
  type Facet,
  type FacetKey,
} from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";

export type FilterOption = {
  id: string;
  label: string;
  /** City or radius, under the name. */
  detail?: string;
  count: number;
  /** Its first shows are still loading. */
  pending?: boolean;
};

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Gap between the popover and the edges of the space it can use. */
const EDGE = 12;

/**
 * One Discover filter: a chip that names what it filters by, and a
 * searchable list of what the user follows. Picks apply as they are ticked.
 * The list is a popover under the chip, or a sheet on compact widths, where
 * the chip row scrolls sideways and would clip a popover.
 */
export function FilterMenu({
  facet,
  value,
  options,
  anyCount,
  showCounts,
  sheet,
  resultCount,
  onChange,
  onFollow,
}: {
  facet: FacetKey;
  value: Facet;
  options: readonly FilterOption[];
  anyCount: number;
  showCounts: boolean;
  sheet: boolean;
  /** Shows left with every filter applied, for the sheet's button. */
  resultCount: number;
  onChange: (next: Facet) => void;
  /** Opens the place to follow another one. */
  onFollow: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const popId = useId();
  const copy = FACET_COPY[facet];
  const on = value !== null;
  const label = facetChipLabel(facet, value, (_, id) => options.find((o) => o.id === id)?.label);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) chipRef.current?.focus({ preventScroll: true });
  };

  // Keep the popover inside the window: slide it left when the chip sits
  // near the right edge, and cap its height at what is left below the chip.
  useIsoLayoutEffect(() => {
    if (!open || sheet) return;
    const place = () => {
      const root = rootRef.current;
      const pop = popRef.current;
      if (!root || !pop) return;
      const chip = root.getBoundingClientRect();
      const right = document.documentElement.clientWidth - EDGE;
      pop.style.left = `${Math.min(0, right - (chip.left + pop.offsetWidth))}px`;
      pop.style.maxHeight = `${Math.max(240, window.innerHeight - chip.bottom - 8 - EDGE)}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, sheet]);

  // The chip row scrolls sideways on compact widths. A pick widens the chip,
  // so bring all of it back into view, the clear button included.
  useEffect(() => {
    if (sheet && on && !open) {
      rootRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [sheet, on, open, label]);

  useEffect(() => {
    if (!open || sheet) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, sheet]);

  const body = (
    <FilterMenuBody
      facet={facet}
      value={value}
      options={options}
      anyCount={anyCount}
      showCounts={showCounts}
      sheet={sheet}
      onChange={onChange}
      onFollow={() => {
        setOpen(false);
        onFollow();
      }}
    />
  );

  return (
    <div
      ref={rootRef}
      className="discover-menu"
      onKeyDown={(e) => {
        if (open && !sheet && e.key === "Escape") {
          e.stopPropagation();
          close(true);
        }
      }}
      onBlur={(e) => {
        // Tabbing out of the popover closes it.
        const next = e.relatedTarget;
        if (!sheet && next instanceof Node && !e.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <div className={`dbk-chip discover-menu__chip${on ? " dbk-chip--on" : ""}`}>
        <button
          ref={chipRef}
          type="button"
          className="discover-menu__trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open && !sheet ? popId : undefined}
          aria-label={on ? `${copy.chip} filter: ${label}` : `Filter by ${copy.one}`}
          title={on ? label : undefined}
          data-testid={`discover-filter-${facet}`}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className="discover-menu__label">{label}</span>
          <ChevronDown aria-hidden="true" className="discover-menu__chevron" />
        </button>
        {on && (
          <button
            type="button"
            className="discover-menu__clear"
            aria-label={`Clear ${copy.one} filter`}
            data-testid={`discover-filter-${facet}-clear`}
            onClick={() => {
              onChange(null);
              close(true);
            }}
          >
            <X aria-hidden="true" />
          </button>
        )}
      </div>

      {open && !sheet && (
        <div
          ref={popRef}
          id={popId}
          role="dialog"
          aria-label={`Filter by ${copy.one}`}
          className="discover-menu__pop"
          data-testid={`discover-menu-${facet}`}
        >
          {body}
        </div>
      )}
      {open && sheet && (
        <Modal title={`Filter by ${copy.one}`} onClose={() => setOpen(false)}>
          <div className="discover-menu__sheet" data-testid={`discover-menu-${facet}`}>
            {body}
            <div className="discover-menu__done">
              <Button variant="ink" onClick={() => setOpen(false)}>
                {showCounts
                  ? `Show ${resultCount} ${resultCount === 1 ? "show" : "shows"}`
                  : "Done"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Arrow keys move between the ticks, and from the search field into them. */
function moveBetweenRows(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const stops = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>('input[type="search"], input[type="checkbox"]'),
  );
  const at = stops.indexOf(document.activeElement as HTMLElement);
  const next = stops[at + (e.key === "ArrowDown" ? 1 : -1)];
  if (at === -1 || !next) return;
  e.preventDefault();
  next.focus();
}

function FilterMenuBody({
  facet,
  value,
  options,
  anyCount,
  showCounts,
  sheet,
  onChange,
  onFollow,
}: {
  facet: FacetKey;
  value: Facet;
  options: readonly FilterOption[];
  anyCount: number;
  showCounts: boolean;
  sheet: boolean;
  onChange: (next: Facet) => void;
  onFollow: () => void;
}) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const copy = FACET_COPY[facet];
  const shown = options.filter((o) => matchesSearchQuery(query, [o.label, o.detail]));

  // Straight to typing in the popover. In the sheet, focusing the field
  // would raise a phone's keyboard over the list, so the list takes it.
  useEffect(() => {
    const target = sheet ? listRef.current : (searchRef.current ?? listRef.current);
    target?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on open only
  }, []);

  return (
    <div className="discover-menu__body" onKeyDown={moveBetweenRows}>
      {options.length > 0 && (
        <label className="discover-search discover-menu__search">
          <Search aria-hidden="true" className="discover-search__icon" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Find ${copy.article} ${copy.one} you follow`}
            aria-label={`Find ${copy.article} ${copy.one} you follow`}
            className="discover-search__input"
          />
        </label>
      )}
      <div
        ref={listRef}
        className="discover-menu__list"
        role="group"
        aria-label={`${copy.chip} choices`}
        tabIndex={-1}
      >
        {options.length > 0 && query.trim() === "" && (
          <FilterRow
            label={copy.any}
            count={showCounts ? anyCount : null}
            checked={value === "any"}
            testId={`discover-option-${facet}-any`}
            onToggle={() => onChange(value === "any" ? null : "any")}
          />
        )}
        {shown.map((option) => (
          <FilterRow
            key={option.id}
            label={option.label}
            detail={option.detail}
            count={showCounts ? option.count : null}
            pending={option.pending}
            checked={Array.isArray(value) && value.includes(option.id)}
            testId={`discover-option-${option.id}`}
            onToggle={() => onChange(toggleFacetId(value, option.id))}
          />
        ))}
        {shown.length === 0 && (
          <p className="discover-menu__none">
            {options.length === 0
              ? `You don't follow any ${copy.many} yet.`
              : `No ${copy.one} you follow matches “${query.trim()}”.`}
          </p>
        )}
      </div>
      <button type="button" className="discover-menu__follow" onClick={onFollow}>
        <Plus aria-hidden="true" />
        {options.length === 0 ? `Follow ${copy.article} ${copy.one}` : `Follow another ${copy.one}`}
      </button>
    </div>
  );
}

function FilterRow({
  label,
  detail,
  count,
  pending,
  checked,
  testId,
  onToggle,
}: {
  label: string;
  detail?: string;
  count: number | null;
  pending?: boolean;
  checked: boolean;
  testId: string;
  onToggle: () => void;
}) {
  return (
    <label className="discover-menu__row" data-testid={testId}>
      <input
        type="checkbox"
        className="discover-menu__check"
        checked={checked}
        onChange={onToggle}
      />
      <span className="discover-menu__text">
        <span className="discover-menu__name">{label}</span>
        {detail && <span className="discover-menu__detail">{detail}</span>}
      </span>
      {pending && (
        <>
          <span aria-hidden="true" className="discover-ingest-dot" />
          <span className="sr-only">, loading shows</span>
        </>
      )}
      {count !== null && (
        <span className="discover-menu__count">
          {count}
          <span className="sr-only">{count === 1 ? " show" : " shows"}</span>
        </span>
      )}
    </label>
  );
}
