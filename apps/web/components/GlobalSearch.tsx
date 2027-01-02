"use client";

import {
  useState,
  useEffect,
  useId,
  useRef,
  useMemo,
  useCallback,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Search as SearchIcon, X, MapPin, User, ArrowUpRight } from "lucide-react";
import { Kind, keepSameSearch } from "@showbook/shared";
import { trpc } from "@/lib/trpc";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { DateTile } from "@/components/design-system/DateTile";
import { TicketmasterMark } from "@/components/BrandIcons";
import "./design-system/datebook.css";
import "./GlobalSearch.css";

/** `ticketUrl`: a future show's Ticketmaster page, opened by ⌘↵. */
type FlatItem =
  | { href: string; ticketUrl?: string | null }
  /** "See all 65": lists that group in full, in place. */
  | { expand: SearchGroup };

const SEARCH_GROUPS = ["shows", "performers", "venues"] as const;
type SearchGroup = (typeof SEARCH_GROUPS)[number];

const KINDS = new Set<string>(Object.values(Kind));
function asKind(kind: string | null | undefined): Kind {
  return kind && KINDS.has(kind) ? (kind as Kind) : "unknown";
}

function openTickets(url: string) {
  window.open(url, "_blank", "noopener,noreferrer");
}

function formatShortDate(dateStr: string | null): string {
  if (!dateStr) return "Date TBD";
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// `a[href]` skips tabIndex -1 links: the rows' Tickets links are
// mouse-only, and counting them would make the last one the trap's end.
const FOCUSABLE =
  'a[href]:not([tabindex="-1"]), button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

let openGlobalSearchFn: (() => void) | null = null;
export function openGlobalSearch() { openGlobalSearchFn?.(); }

let pageSearchFn: (() => void) | null = null;
/**
 * While set, the header's search button searches the page it is on instead
 * (Discover on a phone). ⌘K still opens the palette.
 */
export function setPageSearch(open: (() => void) | null) { pageSearchFn = open; }
let headerSearchOpener: HTMLElement | null = null;
export function openHeaderSearch() {
  headerSearchOpener = document.activeElement as HTMLElement | null;
  (pageSearchFn ?? openGlobalSearch)();
}
/** Back to the header's search button, once the page's own search closes. */
export function focusHeaderSearch() { headerSearchOpener?.focus(); }

/**
 * The ⌘K palette: a full-screen sheet under 600 wide, a centred `.float`
 * panel (560 in medium, 640 from 900) otherwise. The input is a combobox
 * over a listbox of results; arrow keys move the highlight, Enter opens
 * it, Escape closes and hands focus back to whatever opened the palette.
 * A future show also opens on Ticketmaster: its row's Tickets button
 * (shown on hover and on the highlighted row), or ⌘↵ / Ctrl+↵.
 */
export function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const listboxId = useId();
  const optionId = (i: number) => `${listboxId}-opt-${i}`;

  const openPalette = useCallback(() => {
    openerRef.current = document.activeElement as HTMLElement | null;
    setActiveIndex(0);
    setOpen(true);
  }, []);

  useEffect(() => {
    openGlobalSearchFn = openPalette;
    return () => { openGlobalSearchFn = null; };
  }, [openPalette]);

  const debouncedQuery = useDebouncedValue(query.trim(), 200);

  const { data: firstPage, isFetching } = trpc.search.global.useQuery(
    { query: debouncedQuery },
    { enabled: open && debouncedQuery.length >= 2 },
  );
  // Groups opened with "See all", for this query only.
  const [expanded, setExpanded] = useState<{ query: string; groups: SearchGroup[] }>({
    query: "",
    groups: [],
  });
  const expandedGroups = expanded.query === debouncedQuery ? expanded.groups : [];
  const {
    data: fullPage,
    isFetching: expanding,
    refetch: refetchFullPage,
  } = trpc.search.global.useQuery(
    { query: debouncedQuery, expand: expandedGroups },
    {
      enabled: open && expandedGroups.length > 0,
      placeholderData: keepSameSearch(debouncedQuery),
    },
  );
  const data = (expandedGroups.length > 0 ? fullPage : undefined) ?? firstPage;
  const expandGroup = (group: SearchGroup) => {
    // Asked for already: loading, or it failed and this is another try.
    if (expandedGroups.includes(group)) {
      if (!expanding) void refetchFullPage();
      return;
    }
    setExpanded({ query: debouncedQuery, groups: [...expandedGroups, group] });
  };

  // Upcoming Ticketmaster events — its own query so the user's own
  // shows/artists/venues render instantly while the TM round-trip loads.
  const futureShowsQuery = trpc.search.futureShows.useQuery(
    { query: debouncedQuery },
    { enabled: open && debouncedQuery.length >= 2 },
  );

  const flatItems = useMemo<FlatItem[]>(() => {
    const items: FlatItem[] = [];
    if (data) {
      const rows: Record<SearchGroup, FlatItem[]> = {
        shows: data.shows.map((s) => ({ href: `/shows/${s.id}` })),
        performers: data.performers.map((p) => ({ href: `/artists/${p.id}` })),
        venues: data.venues.map((v) => ({ href: `/venues/${v.id}` })),
      };
      for (const group of SEARCH_GROUPS) {
        items.push(...rows[group]);
        if (data.totals[group] > rows[group].length) items.push({ expand: group });
      }
    }
    items.push(
      ...(futureShowsQuery.data ?? []).map((f) => ({
        href: `/add?tmEventId=${encodeURIComponent(f.tmEventId)}`,
        ticketUrl: f.ticketUrl,
      })),
    );
    return items;
  }, [data, futureShowsQuery.data]);

  const closeAndReset = useCallback(() => {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener !== document.body && opener.isConnected) {
      // After the panel unmounts, so focus isn't trapped inside it.
      setTimeout(() => opener.focus({ preventScroll: true }), 0);
    }
  }, []);

  const navigate = useCallback(
    (href: string) => {
      // Navigation moves focus on its own; don't pull it back to the opener.
      openerRef.current = null;
      router.push(href);
      closeAndReset();
    },
    [router, closeAndReset],
  );

  // Global keyboard shortcut: ⌘K / Ctrl-K toggles the palette.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) closeAndReset();
        else openPalette();
        return;
      }
      // Escape closes it even before focus has reached the input (the
      // panel's own handler stops propagation when focus is inside).
      if (e.key === "Escape" && open) {
        e.preventDefault();
        closeAndReset();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, openPalette, closeAndReset]);

  // Focus the input on open and stop the page behind from scrolling.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      clearTimeout(t);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  // Reset the highlight for a new query's results. Not when a group opens in
  // full: the highlight is then on the first row it added.
  const hasData = Boolean(data);
  useEffect(() => {
    setActiveIndex(0);
  }, [debouncedQuery, hasData]);

  function onPanelKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeAndReset();
      return;
    }
    if (e.key === "Tab") {
      // Keep focus inside the dialog.
      const list = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [],
      );
      const first = list[0];
      const last = list[list.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
    if (flatItems.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % flatItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + flatItems.length) % flatItems.length);
    } else if (
      e.key === "Enter" &&
      e.target === inputRef.current &&
      !e.nativeEvent.isComposing
    ) {
      const item = flatItems[activeIndex];
      if (!item) return;
      e.preventDefault();
      if ("expand" in item) {
        expandGroup(item.expand);
        return;
      }
      // ⌘↵ / Ctrl+↵ opens tickets where a row has them; anywhere else the
      // modifier is ignored and the row opens as usual.
      if ((e.metaKey || e.ctrlKey) && item.ticketUrl) {
        openTickets(item.ticketUrl);
        closeAndReset();
        return;
      }
      navigate(item.href);
    }
  }

  if (!open || typeof document === "undefined") return null;

  const showsList = data?.shows ?? [];
  const performersList = data?.performers ?? [];
  const venuesList = data?.venues ?? [];
  const futureShowsList = futureShowsQuery.data ?? [];

  // Each group is followed by its "See all" option when there are more.
  const hasMore = (group: SearchGroup) =>
    Boolean(data && data.totals[group] > data[group].length);
  const showsStart = 0;
  const performersStart = showsList.length + Number(hasMore("shows"));
  const venuesStart = performersStart + performersList.length + Number(hasMore("performers"));
  const futureShowsStart = venuesStart + venuesList.length + Number(hasMore("venues"));
  const seeAll = (group: SearchGroup, idx: number) =>
    hasMore(group) && (
      <div
        id={optionId(idx)}
        role="option"
        aria-selected={idx === activeIndex}
        tabIndex={-1}
        className={`global-search__see-all${idx === activeIndex ? " global-search__row--active" : ""}`}
        onMouseEnter={() => setActiveIndex(idx)}
        onClick={() => expandGroup(group)}
        data-testid={`global-search-see-all-${group}`}
      >
        {expanding && expandedGroups.includes(group)
          ? "Loading…"
          : `See all ${data!.totals[group]}`}
      </div>
    );

  // Show "Searching…" until both queries have something (or finished).
  const isSearching =
    (isFetching || futureShowsQuery.isFetching) && flatItems.length === 0;
  const hasResults = debouncedQuery.length >= 2 && !isSearching && flatItems.length > 0;
  const activeItem = hasResults ? flatItems[activeIndex] : undefined;
  const activeTicketUrl = activeItem && "ticketUrl" in activeItem ? activeItem.ticketUrl : null;
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

  let status: string | null = null;
  if (debouncedQuery.length < 2) status = "Type at least 2 characters to search";
  else if (isSearching) status = "Searching…";
  else if (flatItems.length === 0) status = "No matches";

  return createPortal(
    <div
      className="global-search__overlay"
      onClick={closeAndReset}
      data-testid="global-search-overlay"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="global-search__panel dbk-float"
        // Focusable itself, and a press on its static parts keeps focus in
        // the combobox, so Escape, the arrows and the Tab trap keep working.
        tabIndex={-1}
        onMouseDown={(e) => {
          const t = e.target as HTMLElement;
          if (!t.closest("input, button, a, [role=option]")) {
            e.preventDefault();
            inputRef.current?.focus();
          }
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onPanelKeyDown}
        data-testid="global-search-panel"
      >
        <div className="global-search__input-row">
          <label className="global-search__field">
            <SearchIcon size={20} className="global-search__input-icon" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-label="Search shows, artists, venues"
              aria-expanded={hasResults}
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-activedescendant={hasResults ? optionId(activeIndex) : undefined}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search shows, artists, venues…"
              className="global-search__input"
              data-testid="global-search-input"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="go"
            />
          </label>
          <button
            type="button"
            onClick={closeAndReset}
            className="global-search__close"
            aria-label="Close"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="global-search__body">
          {status !== null ? (
            <div className="global-search__empty" role="status">
              {status}
            </div>
          ) : null}
          <div
            id={listboxId}
            role="listbox"
            aria-label="Results"
            className="global-search__results"
            hidden={!hasResults}
          >
            {hasResults && (
              <>
                {showsList.length > 0 && (
                  <Section title="Shows" count={data?.totals.shows}>
                    {showsList.map((s, i) => {
                      const idx = showsStart + i;
                      return (
                        <Row
                          key={s.id}
                          id={optionId(idx)}
                          active={idx === activeIndex}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => navigate(`/shows/${s.id}`)}
                          icon={<DateTile date={s.date} kind={asKind(s.kind)} size="sm" tbd={!s.date} />}
                          primary={s.title}
                          secondary={`${s.venueName}${s.venueCity ? ` · ${s.venueCity}` : ""}`}
                          meta={formatShortDate(s.date)}
                          dataTestId="global-search-result-show"
                        />
                      );
                    })}
                    {seeAll("shows", showsStart + showsList.length)}
                  </Section>
                )}
                {performersList.length > 0 && (
                  <Section title="Artists" count={data?.totals.performers}>
                    {performersList.map((p, i) => {
                      const idx = performersStart + i;
                      return (
                        <Row
                          key={p.id}
                          id={optionId(idx)}
                          active={idx === activeIndex}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => navigate(`/artists/${p.id}`)}
                          icon={<IconTile><User size={20} /></IconTile>}
                          primary={p.name}
                          secondary={`${p.showCount} show${p.showCount !== 1 ? "s" : ""}`}
                          dataTestId="global-search-result-performer"
                        />
                      );
                    })}
                    {seeAll("performers", performersStart + performersList.length)}
                  </Section>
                )}
                {venuesList.length > 0 && (
                  <Section title="Venues" count={data?.totals.venues}>
                    {venuesList.map((v, i) => {
                      const idx = venuesStart + i;
                      return (
                        <Row
                          key={v.id}
                          id={optionId(idx)}
                          active={idx === activeIndex}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => navigate(`/venues/${v.id}`)}
                          icon={<IconTile><MapPin size={20} /></IconTile>}
                          primary={v.name}
                          secondary={
                            [
                              v.city ?? "",
                              v.showCount > 0
                                ? `${v.showCount} show${v.showCount !== 1 ? "s" : ""}`
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          }
                          dataTestId="global-search-result-venue"
                        />
                      );
                    })}
                    {seeAll("venues", venuesStart + venuesList.length)}
                  </Section>
                )}
                {futureShowsList.length > 0 && (
                  <Section title="Future shows">
                    {futureShowsList.map((f, i) => {
                      const idx = futureShowsStart + i;
                      return (
                        <Row
                          key={f.tmEventId}
                          id={optionId(idx)}
                          active={idx === activeIndex}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() =>
                            navigate(
                              `/add?tmEventId=${encodeURIComponent(f.tmEventId)}`,
                            )
                          }
                          icon={<DateTile date={f.date} kind={asKind(f.kind)} size="sm" tbd={!f.date} />}
                          primary={f.title}
                          secondary={`${f.venueName}${f.venueCity ? ` · ${f.venueCity}` : ""}`}
                          meta={formatShortDate(f.date)}
                          action={
                            f.ticketUrl ? (
                              <a
                                href={f.ticketUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                // Out of the tab order: in a listbox the
                                // keyboard path is ⌘↵ on the highlighted row.
                                tabIndex={-1}
                                // An option's children are presentational, so
                                // screen readers get the shortcut instead
                                // (aria-keyshortcuts on the row).
                                aria-hidden="true"
                                title="Buy tickets on Ticketmaster"
                                className="global-search__tickets"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  closeAndReset();
                                }}
                                data-testid="global-search-future-show-tickets"
                              >
                                <TicketmasterMark size={16} />
                                Tickets
                                <ArrowUpRight size={14} aria-hidden="true" />
                              </a>
                            ) : undefined
                          }
                          keyShortcuts={f.ticketUrl ? "Meta+Enter Control+Enter" : undefined}
                          dataTestId="global-search-result-future-show"
                        />
                      );
                    })}
                  </Section>
                )}
              </>
            )}
          </div>
        </div>

        <div className="global-search__footer" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> open</span>
          {activeTicketUrl ? (
            <span data-testid="global-search-tickets-hint">
              <kbd>{isMac ? "⌘" : "Ctrl"}</kbd><kbd>↵</kbd> tickets
            </span>
          ) : null}
          <span><kbd>Esc</kbd> close</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  /** Every match, not just the ones listed. */
  count?: number;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="global-search__section">
      <div id={id} className="global-search__section-title">
        {title}
        {count ? <span className="global-search__section-count"> {count}</span> : null}
      </div>
      {children}
    </div>
  );
}

function IconTile({ children }: { children: ReactNode }) {
  return <span className="global-search__icon-tile">{children}</span>;
}

function Row({
  id,
  active,
  onClick,
  onMouseEnter,
  icon,
  primary,
  secondary,
  meta,
  action,
  keyShortcuts,
  dataTestId,
}: {
  id: string;
  active: boolean;
  onClick: () => void;
  onMouseEnter: () => void;
  icon: ReactNode;
  primary: string;
  secondary: string;
  meta?: string;
  /** A trailing control, shown while the row is hovered or highlighted. */
  action?: ReactNode;
  /** `aria-keyshortcuts` for the row's secondary action (⌘↵ tickets). */
  keyShortcuts?: string;
  dataTestId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active && ref.current) {
      ref.current.scrollIntoView?.({ block: "nearest" });
    }
  }, [active]);
  return (
    <div
      ref={ref}
      id={id}
      role="option"
      aria-selected={active}
      tabIndex={-1}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      aria-keyshortcuts={keyShortcuts}
      className={`global-search__row${active ? " global-search__row--active" : ""}${
        action ? " global-search__row--has-action" : ""
      }`}
      data-testid={dataTestId}
    >
      <span className="global-search__row-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="global-search__row-text">
        <span className="global-search__row-primary">{primary}</span>
        {secondary && <span className="global-search__row-secondary">{secondary}</span>}
      </span>
      {meta && <span className="global-search__row-meta">{meta}</span>}
      {action}
    </div>
  );
}
