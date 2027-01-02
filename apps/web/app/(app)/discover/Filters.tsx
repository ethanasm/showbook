"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ChevronDown, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import {
  EMPTY_SELECTION,
  FACET_COPY,
  FACET_KEYS,
  activeFilterCount,
  facetChipLabel,
  isEmptySelection,
  matchesSearchQuery,
  toggleFacetId,
  type DiscoverSelection,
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

type Menu = { any: number; options: readonly FilterOption[] };

/**
 * Every Discover filter behind one button, which counts the ones in use: New,
 * and a list of the venues, artists and regions the user follows. Picks apply
 * as they are ticked. A popover under the button, or a sheet on compact widths.
 */
export function Filters({
  selection,
  menus,
  newCount,
  showCounts,
  sheet,
  resultCount,
  sorts,
  sort,
  onSort,
  onChange,
  onFollow,
}: {
  selection: DiscoverSelection;
  menus: Record<FacetKey, Menu>;
  newCount: number;
  showCounts: boolean;
  sheet: boolean;
  /** Shows left with every filter applied. */
  resultCount: number;
  sorts: readonly { value: string; label: string }[];
  sort: string;
  onSort: (value: string) => void;
  onChange: (next: DiscoverSelection) => void;
  /** Opens the place to follow another one. */
  onFollow: (facet: FacetKey) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const popId = useId();
  const active = activeFilterCount(selection);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus({ preventScroll: true });
  };

  // No taller than what is left of the window below the button.
  useIsoLayoutEffect(() => {
    if (!open || sheet) return;
    const place = () => {
      const button = rootRef.current;
      const pop = popRef.current;
      if (!button || !pop) return;
      const { bottom } = button.getBoundingClientRect();
      pop.style.maxHeight = `${Math.max(240, window.innerHeight - bottom - 8 - EDGE)}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, sheet]);

  useEffect(() => {
    if (!open || sheet) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, sheet]);

  const body = (
    <FiltersBody
      selection={selection}
      menus={menus}
      newCount={newCount}
      showCounts={showCounts}
      sheet={sheet}
      resultCount={resultCount}
      sorts={sorts}
      sort={sort}
      onSort={onSort}
      onChange={onChange}
      onFollow={(facet) => {
        setOpen(false);
        onFollow(facet);
      }}
      onDone={() => close(true)}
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
      <button
        ref={buttonRef}
        type="button"
        className="discover-filters-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open && !sheet ? popId : undefined}
        aria-label={active > 0 ? `Filters, ${active} on` : undefined}
        data-testid="discover-filters"
        onClick={() => setOpen((prev) => !prev)}
      >
        <SlidersHorizontal aria-hidden="true" />
        Filters
        {active > 0 && <span className="discover-filters-btn__count">{active}</span>}
      </button>

      {open && !sheet && (
        <div
          ref={popRef}
          id={popId}
          role="dialog"
          aria-label="Filters"
          className="discover-menu__pop"
          data-testid="discover-filters-panel"
        >
          {body}
        </div>
      )}
      {open && sheet && (
        <Modal title="Filters" onClose={() => setOpen(false)}>
          <div className="discover-menu__sheet" data-testid="discover-filters-panel">
            {body}
          </div>
        </Modal>
      )}
    </div>
  );
}

function FiltersBody({
  selection,
  menus,
  newCount,
  showCounts,
  sheet,
  resultCount,
  sorts,
  sort,
  onSort,
  onChange,
  onFollow,
  onDone,
}: {
  selection: DiscoverSelection;
  menus: Record<FacetKey, Menu>;
  newCount: number;
  showCounts: boolean;
  sheet: boolean;
  resultCount: number;
  sorts: readonly { value: string; label: string }[];
  sort: string;
  onSort: (value: string) => void;
  onChange: (next: DiscoverSelection) => void;
  onFollow: (facet: FacetKey) => void;
  onDone: () => void;
}) {
  const [openFacet, setOpenFacet] = useState<FacetKey | null>(null);
  const firstRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    firstRef.current?.querySelector("input")?.focus({ preventScroll: true });
  }, []);

  return (
    <>
      <div className="discover-facets" ref={firstRef}>
        <FilterRow
          label="New"
          detail="From today’s daily digest"
          count={showCounts ? newCount : null}
          checked={selection.newOnly}
          testId="discover-filter-new"
          onToggle={() => onChange({ ...selection, newOnly: !selection.newOnly })}
        />
        {FACET_KEYS.map((facet) => {
          const copy = FACET_COPY[facet];
          const value = selection[facet];
          const { options, any } = menus[facet];
          const expanded = openFacet === facet;
          const set = (next: Facet) => onChange({ ...selection, [facet]: next });
          return (
            <div key={facet} className="discover-facet">
              <div className="discover-facet__head">
                <button
                  type="button"
                  className="discover-facet__toggle"
                  aria-expanded={expanded}
                  data-testid={`discover-filter-${facet}`}
                  onClick={() => setOpenFacet(expanded ? null : facet)}
                >
                  <span className="discover-facet__name">{copy.chip}</span>{" "}
                  <span className="discover-facet__value">
                    {value === null
                      ? "All"
                      : facetChipLabel(facet, value, (_, id) => options.find((o) => o.id === id)?.label)}
                  </span>
                  <ChevronDown aria-hidden="true" className="discover-facet__chevron" />
                </button>
                {value !== null && (
                  <button
                    type="button"
                    className="discover-facet__clear"
                    aria-label={`Clear ${copy.one} filter`}
                    data-testid={`discover-filter-${facet}-clear`}
                    onClick={(e) => {
                      // This button goes away with the filter.
                      e.currentTarget.parentElement?.querySelector("button")?.focus();
                      set(null);
                    }}
                  >
                    <X aria-hidden="true" />
                  </button>
                )}
              </div>
              {expanded && (
                <div data-testid={`discover-menu-${facet}`}>
                  <FilterMenuBody
                    facet={facet}
                    value={value}
                    options={options}
                    anyCount={any}
                    showCounts={showCounts}
                    sheet={sheet}
                    onChange={set}
                    onFollow={() => onFollow(facet)}
                  />
                </div>
              )}
            </div>
          );
        })}
        <label className="discover-sort">
          <span className="discover-facet__name">Sort</span>{" "}
          <span className="discover-facet__value" aria-hidden="true">
            {sorts.find((o) => o.value === sort)?.label}
          </span>
          <ChevronDown aria-hidden="true" className="discover-facet__chevron" />
          <select
            aria-label="Sort the feed"
            value={sort}
            onChange={(e) => onSort(e.target.value)}
            className="discover-sort__select"
            data-testid="discover-sort"
          >
            {sorts.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="discover-menu__done" ref={footRef}>
        {!isEmptySelection(selection) && (
          <Button
            variant="soft"
            data-testid="discover-filter-all"
            onClick={() => {
              // This button goes away with the last filter.
              footRef.current?.querySelector<HTMLElement>("button:last-child")?.focus();
              onChange(EMPTY_SELECTION);
            }}
          >
            Clear all
          </Button>
        )}
        <Button variant="ink" onClick={onDone} data-testid="discover-filters-done">
          {showCounts ? `Show ${resultCount} ${resultCount === 1 ? "show" : "shows"}` : "Done"}
        </Button>
      </div>
    </>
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
