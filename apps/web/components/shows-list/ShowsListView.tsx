"use client";

import { fs } from "@/lib/type-scale";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { trpc } from "@/lib/trpc";
import {
  EmptyState,
  ShowRow,
} from "@/components/design-system";
import {
  Archive,
  Calendar,
  ArrowDownUp,
  ChevronDown,
  Download,
  Mail,
  Eye,
} from "lucide-react";
import { useCompactMode } from "@/lib/useCompactMode";
import { useIsMobile } from "@/lib/useIsMobile";
import { useShowContextMenu } from "@/lib/useShowContextMenu";
import { PaginationFooter } from "@/components/PaginationFooter";
import { ListSearchBar } from "@/components/ListSearchBar";
import {
  getHeadliner,
  getHeadlinerId,
  getHeadlinerImageUrl,
  getSupport,
  getSupportPerformers,
} from "@/lib/show-accessors";
import {
  MODE_LABELS,
  getNeighborhood,
  toDateParts,
  type ShowData,
  type ShowsListMode,
  type ShowsView,
  type SortField,
  type ViewMode,
} from "./helpers";
import { StatsView } from "./StatsView";
import { CalendarView } from "./CalendarView";
import { FilterBar } from "./FilterBar";
import { useShowsFilter } from "./useShowsFilter";
import { useBulkImportScan, type ImportSource } from "./useBulkImportScan";
import { BulkImportModal, GmailConsentModal } from "./BulkImportModal";


// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

// `ShowsListMode` is re-exported so the existing `import { type ShowsListMode }
// from "@/components/shows-list/ShowsListView"` consumers stay green.
export type { ShowsListMode } from "./helpers";

interface ShowsListViewProps {
  mode: ShowsListMode;
  /** Switches the Upcoming | Past segment. The /shows route owns the URL. */
  onViewChange?: (view: ShowsView) => void;
}

export default function ShowsListView({ mode, onViewChange }: ShowsListViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const compact = useCompactMode();
  const isMobile = useIsMobile();

  const labels = MODE_LABELS[mode];
  const isUpcoming = mode === "upcoming";
  const isLogbook = mode === "logbook";
  const selfHref = `/shows?view=${isUpcoming ? "upcoming" : "past"}`;

  const PAGE_SIZE = compact ? 10 : 12;

  // Show row context menu + watching → ticketed transition modal.
  const {
    openContextMenu: handleContextMenu,
    portal: showContextMenuPortal,
  } = useShowContextMenu<ShowData>();

  // One "Import" button opens the importers: a dropdown on desktop, a bottom
  // sheet on phones. Delete all lives in Preferences → Danger zone now.
  const [importOpen, setImportOpen] = useState(false);
  // Only one trigger/menu pair is mounted at a time (desktop or phone).
  const importTriggerRef = useRef<HTMLButtonElement>(null);
  const importMenuRef = useRef<HTMLDivElement>(null);

  // Menu keyboard behaviour: focus the first item on open, Escape closes
  // and returns focus to the trigger, arrows / Home / End move between items.
  useEffect(() => {
    if (!importOpen) return;
    const items = () =>
      Array.from(importMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    items()[0]?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setImportOpen(false);
        importTriggerRef.current?.focus();
        return;
      }
      const list = items();
      if (list.length === 0) return;
      const at = list.indexOf(document.activeElement as HTMLElement);
      let next = -1;
      if (e.key === "ArrowDown") next = (at + 1) % list.length;
      else if (e.key === "ArrowUp") next = (at - 1 + list.length) % list.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = list.length - 1;
      if (next >= 0) {
        e.preventDefault();
        list[next].focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [importOpen]);

  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    staleTime: 60_000,
  });
  const acceptGmailScanMutation = trpc.preferences.acceptGmailScan.useMutation();

  const filter = useShowsFilter({ mode, pageSize: PAGE_SIZE });
  const {
    isLoading, error,
    shows, allShowsUnfiltered,
    viewMode, setViewMode,
    selectedYear, setSelectedYear,
    selectedKind, setSelectedKind,
    upcomingFilter, setUpcomingFilter,
    searchQuery, setSearchQuery,
    sort, setSort,
    currentPage, setCurrentPage,
    calView, setCalView,
    calMonth, setCalMonth,
    calYear, setCalYear,
    statsTimeframe, setStatsTimeframe,
    filteredShows, pagedShows, dateTbdShows,
    totalPages,
    yearButtons,
    ticketedCount, watchingCount,
  } = filter;

  const sortOptions: { value: `${SortField}:${"asc" | "desc"}`; label: string }[] = [
    ...(isUpcoming
      ? [
          { value: "date:asc" as const, label: "Soonest first" },
          { value: "date:desc" as const, label: "Latest first" },
        ]
      : [
          { value: "date:desc" as const, label: "Newest first" },
          { value: "date:asc" as const, label: "Oldest first" },
        ]),
    { value: "headliner:asc", label: "Artist A–Z" },
    { value: "venue:asc", label: "Venue A–Z" },
  ];

  // Same query (and cache entry) the sidebar badge reads.
  const segmentCounts = trpc.shows.countsByMode.useQuery(undefined, {
    staleTime: 60_000,
  }).data;

  const utils = trpc.useUtils();

  const isDuplicate = useCallback(
    (ticket: { headliner: string; date: string | null }) => {
      if (allShowsUnfiltered.length === 0) return false;
      return allShowsUnfiltered.some((show) => {
        const headlinerMatch = show.showPerformers.some(
          (sp) =>
            sp.role === "headliner" &&
            sp.performer.name.toLowerCase() === ticket.headliner.toLowerCase(),
        );
        const dateMatch = ticket.date != null && show.date === ticket.date;
        return headlinerMatch && dateMatch;
      });
    },
    [allShowsUnfiltered],
  );

  const scan = useBulkImportScan({ isDuplicate });

  const importSources: {
    source: ImportSource;
    label: string;
    desc: string;
    icon: React.ReactNode;
  }[] = [
    { source: "gmail", label: "Gmail", desc: "Scan ticket confirmation emails", icon: <Image src="/google-g.svg" alt="" width={16} height={16} /> },
    { source: "setlistfm", label: "setlist.fm", desc: "Shows you marked attended", icon: <Mail size={16} /> },
  ];

  // Back-compat: ?gmail=1 still opens Gmail. New: ?import=gmail|setlistfm.
  useEffect(() => {
    const importParam = searchParams.get("import");
    const isValidImport =
      importParam === "gmail" || importParam === "setlistfm";
    if (isValidImport) {
      scan.openModal(importParam as ImportSource);
      router.replace(selfHref);
      return;
    }
    if (searchParams.get("gmail") === "1") {
      scan.openModal("gmail");
      router.replace(selfHref);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps


  // ---------------------------------------------------------------------------
  // Render: Loading / Error
  // ---------------------------------------------------------------------------

  if (isLoading) {
    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
        {/* skeleton mode/filter header */}
        <div style={{ padding: "14px var(--page-pad-x)", borderBottom: "1px solid var(--rule)", flexShrink: 0, height: 52 }} />
        {/* skeleton stats strip */}
        <div style={{ padding: "12px var(--page-pad-x)", borderBottom: "1px solid var(--rule)", flexShrink: 0, height: 64, background: "var(--surface)" }} />
        {/* skeleton table rows */}
        <div style={{ flex: 1, minHeight: 0, padding: "12px var(--page-pad-x) 24px", overflow: "hidden" }}>
          <div style={{ background: "var(--surface)" }}>
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i} style={{ height: 48, borderBottom: "1px solid var(--rule)", background: "var(--surface)" }} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: 300, fontFamily: "var(--font-geist-sans), sans-serif", fontSize: "0.85rem", color: "var(--kind-theatre)" }}>
        Failed to load shows.
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Render: Header
  // ---------------------------------------------------------------------------

  function renderHeader() {
    // Stats is past-context only — total spent / new artists / rhythm don't
    // make sense for a future-only view. Calendar lives on both pages but
    // is scoped to that page's state set via filteredShows.
    const allModes: { k: ViewMode; l: string; Ic: React.ComponentType<{ size?: number; color?: string }> }[] = [
      { k: "list", l: "List", Ic: Archive },
      { k: "calendar", l: "Calendar", Ic: Calendar },
      { k: "stats", l: "Stats", Ic: ArrowDownUp },
    ];
    const modes = isUpcoming ? allModes.filter((m) => m.k !== "stats") : allModes;

    const tabsRow = (
      <div style={{ display: "flex", alignItems: "stretch", border: "1px solid var(--rule-strong)" }}>
        {modes.map(({ k, l, Ic }, i) => {
          const active = k === viewMode;
          return (
            <button
              key={k}
              onClick={() => setViewMode(k)}
              style={{
                border: "none",
                cursor: "pointer",
                borderRight: i === modes.length - 1 ? "none" : "1px solid var(--rule-strong)",
                background: active ? "var(--ink)" : "transparent",
                color: active ? "var(--bg)" : "var(--ink)",
                padding: isMobile ? "10px 12px" : "10px 18px",
                fontFamily: "var(--font-geist-sans), sans-serif",
                fontSize: fs.body,
                fontWeight: active ? 600 : 500,
                letterSpacing: -0.2,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                flex: isMobile ? 1 : "0 0 auto",
              }}
            >
              <Ic size={14} />
              <span>{l}</span>
            </button>
          );
        })}
      </div>
    );

    const segments: { view: ShowsView; label: string; count?: number }[] = [
      { view: "upcoming", label: "Upcoming", count: segmentCounts?.upcoming },
      { view: "past", label: "Past", count: segmentCounts?.logbook },
    ];
    const activeView: ShowsView = isUpcoming ? "upcoming" : "past";

    const titleBlock = (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h1 style={{
          margin: 0,
          fontFamily: "var(--font-geist-sans), sans-serif",
          fontSize: fs.page,
          fontWeight: 600,
          color: "var(--ink)",
          letterSpacing: "-0.035em",
          lineHeight: 1.05,
        }}>
          Shows
        </h1>
        <div
          role="group"
          aria-label="Upcoming or past shows"
          data-testid="shows-segment"
          style={{ display: "flex", gap: 20 }}
        >
          {segments.map(({ view, label, count }) => {
            const active = view === activeView;
            return (
              <button
                key={view}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  if (!active) onViewChange?.(view);
                }}
                style={{
                  border: "none",
                  borderBottom: `2px solid ${active ? "var(--ink)" : "transparent"}`,
                  background: "transparent",
                  padding: "0 0 4px",
                  cursor: active ? "default" : "pointer",
                  fontFamily: "var(--font-geist-sans), sans-serif",
                  fontSize: fs.row,
                  fontWeight: active ? 600 : 500,
                  color: active ? "var(--ink)" : "var(--muted)",
                  display: "flex",
                  alignItems: "baseline",
                  gap: 6,
                }}
              >
                {label}
                {count !== undefined && (
                  <span style={{ fontSize: fs.body, fontWeight: 400, color: "var(--faint)" }}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );

    if (isMobile) {
      // Mobile header: title + single Import button on one row, then
      // full-width tabs below. The importers live in a bottom sheet
      // behind the Import button.
      // The right padding (52px) leaves room for the floating
      // GlobalSearch trigger at top-right (position: fixed; right: 12px;
      // ~30px wide) so the Import button doesn't sit under it.
      return (
        <div style={{
          padding: "14px 16px 14px 16px",
          display: "flex",
          flexDirection: "column",
          gap: 14,
          borderBottom: "1px solid var(--rule)",
        }}>
          <div style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            paddingRight: 52,
          }}>
            {titleBlock}
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              aria-haspopup="menu"
              aria-expanded={importOpen}
              data-testid="mobile-import-trigger"
              ref={importTriggerRef}
              style={{
                border: "1px solid var(--rule-strong)",
                cursor: "pointer",
                background: "transparent",
                color: "var(--ink)",
                padding: "7px 12px",
                fontFamily: "var(--font-geist-sans), sans-serif",
                fontSize: fs.body,
                fontWeight: 500,
                letterSpacing: -0.2,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                flexShrink: 0,
                marginTop: 2,
              }}
            >
              <span>Import</span>
              <span aria-hidden style={{ fontSize: fs.meta }}>▾</span>
            </button>
          </div>
          {tabsRow}
        </div>
      );
    }

    return (
      <div style={{
        padding: "16px var(--page-pad-x)",
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 0,
        borderBottom: "1px solid var(--rule)",
      }}>
        {titleBlock}
        <div style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        }}>
          <div style={{ position: "relative" }}>
            <button
              type="button"
              onClick={() => setImportOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={importOpen}
              data-testid="import-trigger"
              ref={importTriggerRef}
              style={{
                border: "1px solid var(--rule-strong)",
                cursor: "pointer",
                background: "transparent",
                color: "var(--ink)",
                padding: "10px 14px",
                fontFamily: "var(--font-geist-sans), sans-serif",
                fontSize: fs.body,
                fontWeight: 500,
                letterSpacing: -0.2,
                display: "flex",
                alignItems: "center",
                gap: 7,
              }}
            >
              <Download size={14} />
              <span>Import</span>
              <ChevronDown size={14} />
            </button>
            {importOpen && (
              <>
                <div
                  role="presentation"
                  onClick={() => setImportOpen(false)}
                  style={{ position: "fixed", inset: 0, zIndex: 40 }}
                />
                <div
                  role="menu"
                  ref={importMenuRef}
                  aria-label="Import shows"
                  style={{
                    position: "absolute",
                    top: "calc(100% + 6px)",
                    right: 0,
                    zIndex: 41,
                    width: 260,
                    background: "var(--surface)",
                    border: "1px solid var(--rule-strong)",
                    padding: 6,
                    display: "flex",
                    flexDirection: "column",
                  }}
                >
                  {importSources.map(({ source, label, desc, icon }) => (
                    <button
                      key={source}
                      type="button"
                      role="menuitem"
                      data-testid={`import-${source}`}
                      onClick={() => {
                        setImportOpen(false);
                        scan.openModal(source);
                      }}
                      className="shows-import-menu__item"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        width: "100%",
                        padding: "10px 10px",
                        border: "none",
                        background: "transparent",
                        color: "var(--ink)",
                        cursor: "pointer",
                        fontFamily: "var(--font-geist-sans), sans-serif",
                        textAlign: "left",
                      }}
                    >
                      <span style={{ width: 16, display: "inline-flex", justifyContent: "center", flexShrink: 0 }}>{icon}</span>
                      <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                        <span style={{ fontSize: fs.body, fontWeight: 500 }}>{label}</span>
                        <span style={{ fontSize: fs.meta, color: "var(--muted)", marginTop: 1 }}>{desc}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          {tabsRow}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Render: List Mode
  // ---------------------------------------------------------------------------

  function renderList() {
    if (filteredShows.length === 0 && searchQuery.trim() !== "") {
      // A search is active and nothing matched — a search-specific empty
      // state with a one-tap clear, not the onboarding hero (which would
      // wrongly imply an empty logbook).
      return (
        <div style={{ padding: isMobile ? "20px 16px" : "28px var(--page-pad-x)" }}>
          <EmptyState
            kind="shows"
            title="No matches"
            body={`No ${isUpcoming ? "upcoming" : "past"} shows match “${searchQuery.trim()}”.`}
            action={
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                style={{
                  padding: "10px 18px",
                  background: "transparent",
                  color: "var(--ink)",
                  border: "1px solid var(--rule-strong)",
                  borderRadius: 8,
                  cursor: "pointer",
                  fontFamily: "var(--font-geist-sans), sans-serif",
                  fontSize: fs.meta,
                  fontWeight: 500,
                }}
              >
                Clear search
              </button>
            }
          />
        </div>
      );
    }
    if (filteredShows.length === 0) {
      // Empty-state asymmetry per the IA cleanup plan:
      //   /upcoming → Discover-leaning ("Nothing on the horizon")
      //   /logbook  → Gmail-leaning ("Your history starts here")
      const primary = isUpcoming ? (
        <Link
          href="/discover"
          style={{
            padding: "10px 18px",
            background: "var(--ink)",
            color: "var(--bg)",
            border: "none",
            borderRadius: 8,
            cursor: "pointer",
            fontFamily: "var(--font-geist-sans), sans-serif",
            fontSize: fs.meta,
            fontWeight: 500,
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            textDecoration: "none",
          }}
        >
          <Eye size={13} />
          Find shows in Discover
        </Link>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
          <button
            type="button"
            onClick={() => scan.openModal("gmail")}
            style={{
              padding: "10px 18px",
              background: "var(--ink)",
              color: "var(--bg)",
              border: "none",
              borderRadius: 8,
              cursor: "pointer",
              fontFamily: "var(--font-geist-sans), sans-serif",
              fontSize: fs.meta,
              fontWeight: 500,
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Image src="/google-g.svg" alt="" width={14} height={14} />
            Gmail
          </button>
          <button
            type="button"
            onClick={() => scan.openModal("setlistfm")}
            style={{
              padding: "10px 18px",
              background: "transparent",
              color: "var(--ink)",
              border: "1px solid var(--rule-strong)",
              borderRadius: 8,
              cursor: "pointer",
              fontFamily: "var(--font-geist-sans), sans-serif",
              fontSize: fs.meta,
              fontWeight: 500,
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Mail size={13} />
            setlist.fm
          </button>
        </div>
      );
      const secondary = (
        <Link
          href="/add"
          style={{
            padding: "10px 18px",
            background: "transparent",
            color: "var(--ink)",
            border: "1px solid var(--rule-strong)",
            borderRadius: 8,
            cursor: "pointer",
            fontFamily: "var(--font-geist-sans), sans-serif",
            fontSize: fs.meta,
            fontWeight: 500,
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            textDecoration: "none",
          }}
        >
          {isUpcoming ? "Add a show" : "Add a past show"}
        </Link>
      );
      return (
        <div style={{ padding: isMobile ? "20px 16px" : "28px var(--page-pad-x)" }}>
          <EmptyState
            kind="shows"
            title={labels.emptyTitle}
            body={labels.emptyBody}
            action={
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
                {primary}
                {secondary}
              </div>
            }
          />
        </div>
      );
    }

    return (
      <div style={{
        background: "var(--bg)",
        display: "flex",
        flexDirection: "column",
        // Desktop keeps the inner scroll so the toolbar above stays
        // pinned. Mobile lets the page scroll as a whole — otherwise
        // the visible list area shrinks to ~1.5 rows once the header
        // and filter bar take their share of a 700px viewport.
        ...(isMobile ? {} : { flex: 1, minHeight: 0, overflow: "auto" }),
      }}>
        {/* Date-TBD rail (Upcoming only): watching shows with no date set
            yet — typically a multi-night theatre run the user wants to
            see but hasn't picked a night for. Surfaced separately so they
            don't sink to the bottom of a date-asc sort. */}
        {isUpcoming && dateTbdShows.length > 0 && (
          <div data-testid="date-tbd-rail" style={{ padding: isMobile ? "12px 16px 0" : "14px var(--page-pad-x) 0", display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{
              fontFamily: "var(--font-geist-sans), sans-serif",
              fontSize: fs.meta,
              color: "var(--muted)",
            }}>
              Date TBD &middot; {dateTbdShows.length}
            </div>
            <div style={{
              fontFamily: "var(--font-geist-sans), sans-serif",
              fontSize: fs.meta,
              color: "var(--faint)",
              lineHeight: 1.5,
            }}>
              {dateTbdShows.map((s, i) => (
                <span key={s.id}>
                  <Link
                    href={`/shows/${s.id}`}
                    style={{ color: "var(--ink)", textDecoration: "none" }}
                  >
                    {getHeadliner(s)}
                  </Link>
                  {i < dateTbdShows.length - 1 ? " · " : ""}
                </span>
              ))}
            </div>
          </div>
        )}
        {/* Summary + sort. The segment and filter bar already carry the
            counts, so this row only adds the ticketed/watching split
            (upcoming) and the sort order. */}
        <div style={{ padding: isMobile ? "14px 16px 6px" : "16px var(--page-pad-x) 6px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
          <div style={{
            fontFamily: "var(--font-geist-sans), sans-serif",
            fontSize: fs.body,
            color: "var(--muted)",
          }}>
            {isUpcoming ? `${ticketedCount} ticketed · ${watchingCount} watching` : null}
          </div>
          <label style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            fontFamily: "var(--font-geist-sans), sans-serif",
            fontSize: fs.body,
            color: "var(--muted)",
          }}>
            Sort
            <select
              data-testid="shows-sort"
              value={`${sort.field}:${sort.dir}`}
              onChange={(e) => {
                const [field, dir] = e.target.value.split(":") as [SortField, "asc" | "desc"];
                setSort({ field, dir });
              }}
              style={{
                fontFamily: "var(--font-geist-sans), sans-serif",
                fontSize: fs.body,
                color: "var(--ink)",
                background: "transparent",
                border: "1px solid var(--rule-strong)",
                padding: "5px 8px",
                cursor: "pointer",
              }}
            >
              {sortOptions.map(({ value, label }) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
        </div>

        {/* Show list */}
        <div className="shows-list-table" style={{ margin: isMobile ? "4px 12px 0" : "4px var(--page-pad-x) 0", background: "var(--surface)" }}>
          {pagedShows.map((show) => (
            <div
              key={show.id}
              data-show-id={show.id}
              onContextMenu={(e) => handleContextMenu(e, show)}
            >
              <ShowRow
                show={{
                  kind: show.kind,
                  state: show.state,
                  headliner: getHeadliner(show),
                  headlinerId: getHeadlinerId(show),
                  imageUrl: getHeadlinerImageUrl(show),
                  support: getSupport(show),
                  supportPerformers: getSupportPerformers(show),
                  venue: show.venue.name,
                  venueId: show.venue.id,
                  showId: show.id,
                  neighborhood: getNeighborhood(show),
                  date: toDateParts(show.date),
                  seat: show.seat ?? undefined,
                  paid: show.pricePaid ? parseFloat(show.pricePaid) : undefined,
                  ticketCount: show.ticketCount,
                }}
                missingCoords={show.venue.latitude == null || show.venue.longitude == null}
                hideChevron
                lean
              />
            </div>
          ))}
        </div>

        <PaginationFooter
          currentPage={currentPage}
          totalPages={totalPages}
          pageSize={PAGE_SIZE}
          totalItems={filteredShows.length}
          itemLabel="shows"
          onPageChange={setCurrentPage}
        />
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Render: Page
  // ---------------------------------------------------------------------------

  return (
    <div style={{
      display: "flex",
      flexDirection: "column",
      // Desktop pins the whole shell to the viewport height and lets the
      // inner list/stats/calendar scroll inside their own container.
      // Mobile lets the entire page scroll naturally so the user can
      // reach the pagination footer and Stats sections beyond the fold
      // without fighting a nested scroll inside a 700px-tall column.
      ...(isMobile ? {} : { height: "100%", minHeight: 0 }),
    }}>
      {renderHeader()}
      {viewMode === "list" && (
        <ListSearchBar
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search shows, artists, venues…"
          isMobile={isMobile}
          testId="shows-search-input"
        />
      )}
      <FilterBar
        isMobile={isMobile}
        isLogbook={isLogbook}
        yearButtons={yearButtons}
        selectedYear={selectedYear}
        onSelectYear={setSelectedYear}
        upcomingFilter={upcomingFilter}
        onUpcomingFilterChange={setUpcomingFilter}
        selectedKind={selectedKind}
        onSelectKind={setSelectedKind}
        filteredCount={filteredShows.length}
      />

      {viewMode === "list" && renderList()}
      {viewMode === "calendar" && (
        <CalendarView
          shows={shows}
          allShows={allShowsUnfiltered}
          calView={calView}
          calMonth={calMonth}
          calYear={calYear}
          setCalView={setCalView}
          setCalMonth={setCalMonth}
          setCalYear={setCalYear}
          isMobile={isMobile}
        />
      )}
      {viewMode === "stats" && (
        <StatsView
          shows={allShowsUnfiltered}
          timeframe={statsTimeframe}
          onTimeframeChange={setStatsTimeframe}
          isMobile={isMobile}
        />
      )}

      {isMobile && importOpen && (
        <div
          onClick={() => setImportOpen(false)}
          role="presentation"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.45)",
            zIndex: 150,
            display: "flex",
            alignItems: "flex-end",
          }}
        >
          <div
            role="menu"
            ref={importMenuRef}
            aria-label="Import shows"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "var(--bg)",
              width: "100%",
              borderTop: "1px solid var(--rule-strong)",
              padding: "16px 16px calc(20px + env(safe-area-inset-bottom, 0px))",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div style={{
              fontFamily: "var(--font-geist-sans), sans-serif",
              fontSize: fs.meta,
              color: "var(--muted)",
              marginBottom: 4,
              padding: "0 2px",
            }}>
              Import from
            </div>
            {importSources.map(({ source, label, desc, icon }) => (
              <button
                key={source}
                type="button"
                role="menuitem"
                data-testid={`mobile-import-${source}`}
                onClick={() => {
                  setImportOpen(false);
                  scan.openModal(source);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  width: "100%",
                  padding: "14px 14px",
                  border: "1px solid var(--rule-strong)",
                  background: "var(--surface)",
                  color: "var(--ink)",
                  cursor: "pointer",
                  fontFamily: "var(--font-geist-sans), sans-serif",
                  textAlign: "left",
                }}
              >
                <span style={{ width: 18, display: "inline-flex", justifyContent: "center", flexShrink: 0 }}>{icon}</span>
                <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                  <span style={{ fontSize: fs.body, fontWeight: 600, letterSpacing: -0.2 }}>{label}</span>
                  <span style={{
                    fontFamily: "var(--font-geist-sans), sans-serif",
                    fontSize: fs.meta,
                    color: "var(--muted)",
                    marginTop: 2,
                  }}>{desc}</span>
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              style={{
                marginTop: 6,
                width: "100%",
                padding: "12px",
                border: "1px solid var(--rule)",
                background: "transparent",
                color: "var(--muted)",
                cursor: "pointer",
                fontFamily: "var(--font-geist-sans), sans-serif",
                fontSize: fs.meta,
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Show row context menu + watching → ticketed transition modal */}
      {showContextMenuPortal}

      {/* Bulk import modal — Gmail / setlist.fm share this UI. */}
      <BulkImportModal
        scan={scan}
        isDuplicate={isDuplicate}
        gmailScanAccepted={Boolean(prefsQuery.data?.preferences?.acceptedGmailScanAt)}
      />

      {scan.pendingGmailToken ? (
        <GmailConsentModal
          submitting={acceptGmailScanMutation.isPending}
          onCancel={() => scan.setPendingGmailToken(null)}
          onAccept={async () => {
            try {
              await acceptGmailScanMutation.mutateAsync();
              await utils.preferences.get.invalidate();
              const tok = scan.pendingGmailToken;
              scan.setPendingGmailToken(null);
              if (tok) scan.startGmailScan(tok);
            } catch {
              // The mutation surfaces its own toast via the global
              // tRPC error wrapper; just keep the modal up so the
              // user can retry without losing the held token.
            }
          }}
        />
      ) : null}
    </div>
  );
}
