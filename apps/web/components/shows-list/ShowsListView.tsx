"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, Download, Forward, Mail, Plus, Search, Ticket, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system";
import { useCompactMode } from "@/lib/useCompactMode";
import { useShowContextMenu } from "@/lib/useShowContextMenu";
import { PaginationFooter } from "@/components/PaginationFooter";
import { getHeadliner } from "@/lib/show-accessors";
import {
  MODE_LABELS,
  getUniqueYears,
  groupByMonth,
  type ShowData,
  type ShowsListMode,
  type ShowsView,
  type SortField,
  type ViewMode,
} from "./helpers";
import { StatsView } from "./StatsView";
import { PrivateCalendarEntry } from "@/components/schedule";
import { CalendarView } from "./CalendarView";
import { FilterBar } from "./FilterBar";
import { ShowsListRow } from "./ShowsListRow";
import { useToday } from "./useToday";
import { useShowsFilter } from "./useShowsFilter";
import { useBulkImportScan, type ImportSource } from "./useBulkImportScan";
import { BulkImportModal, GmailConsentModal } from "./BulkImportModal";
import "@/components/design-system/datebook.css";
import "./shows-list.css";
import { SHOW_STATE_LABELS } from "@showbook/shared";

// `ShowsListMode` is re-exported so the existing `import { type ShowsListMode }
// from "@/components/shows-list/ShowsListView"` consumers stay green.
export type { ShowsListMode } from "./helpers";

interface ShowsListViewProps {
  mode: ShowsListMode;
  /** The day the server rendered the page for (YYYY-MM-DD). */
  serverToday: string;
  /** Switches the Upcoming | Past segment. The /shows route owns the URL. */
  onViewChange?: (view: ShowsView) => void;
}

const VIEW_LABELS: Record<ViewMode, string> = {
  list: "List",
  calendar: "Calendar",
  stats: "Stats",
};

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export default function ShowsListView({ mode, serverToday, onViewChange }: ShowsListViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const compact = useCompactMode();
  const today = useToday();

  const labels = MODE_LABELS[mode];
  const isUpcoming = mode === "upcoming";
  const isLogbook = mode === "logbook";
  const selfHref = `/shows?view=${isUpcoming ? "upcoming" : "past"}`;

  const PAGE_SIZE = compact ? 10 : 12;

  // Row menu (Edit, state changes, Ticketmaster, Delete) and the
  // watching → ticketed transition modal.
  const { buildMenuItems, portal: showContextMenuPortal } = useShowContextMenu<ShowData>();

  // One Import button opens the importers: a dropdown, or a bottom sheet
  // under 600. Delete all lives in Settings.
  const [importOpen, setImportOpen] = useState(false);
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
      if (e.key === "Tab") {
        setImportOpen(false);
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
        list[next]!.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [importOpen]);

  const prefsQuery = trpc.preferences.get.useQuery(undefined, { staleTime: 60_000 });
  const acceptGmailScanMutation = trpc.preferences.acceptGmailScan.useMutation();

  const filter = useShowsFilter({ mode, pageSize: PAGE_SIZE, serverToday });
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

  // Same query (and cache entry) the top bar badge reads.
  const segmentCounts = trpc.shows.countsByMode.useQuery(undefined, {
    staleTime: 60_000,
  }).data;

  const utils = trpc.useUtils();

  // Forwarded tickets arrive with nobody signed in; this is where the user
  // finds out some are waiting. Zero on servers without email forwarding.
  const forwarded = trpc.emailForwarding.pendingCount.useQuery(undefined, { staleTime: 60_000 }).data;
  const forwardedPending = (forwarded?.count ?? 0) + (forwarded?.unread ?? 0);
  // The Import menu offers forwarding only where the server has an inbound
  // mail domain; elsewhere the Settings row it links to does not exist.
  const forwardingAvailable =
    trpc.emailForwarding.status.useQuery(undefined, { staleTime: 5 * 60_000 }).data?.configured ===
    true;

  const isDuplicate = useCallback(
    (ticket: { headliner: string; date: string | null; duplicate?: boolean; unsure?: boolean }) => {
      // A Gmail ticket comes back from the server already compared.
      if (ticket.duplicate !== undefined) return ticket.duplicate && !ticket.unsure;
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
    { source: "gmail", label: "Gmail", desc: "Scan ticket confirmation emails", icon: <Image src="/google-g.svg" alt="" width={18} height={18} /> },
    { source: "setlistfm", label: "setlist.fm", desc: "Shows you marked attended", icon: <Mail size={18} aria-hidden="true" /> },
  ];

  // Back-compat: ?gmail=1 still opens Gmail. New: ?import=gmail|setlistfm.
  useEffect(() => {
    const importParam = searchParams.get("import");
    const isValidImport = importParam === "gmail" || importParam === "setlistfm";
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
  // Loading / error
  // ---------------------------------------------------------------------------

  if (isLoading) {
    return (
      <div className="sl" aria-busy="true">
        <h1 className="sl-head__title">Shows</h1>
        <div className="sl-skel sl-skel--chips" />
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="sl-skel sl-skel--row" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="sl">
        <h1 className="sl-head__title">Shows</h1>
        <p className="sl-error" role="alert">Failed to load shows.</p>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Header
  // ---------------------------------------------------------------------------

  const upcomingTotal = ticketedCount + watchingCount;
  const pastYears = getUniqueYears(allShowsUnfiltered.filter((s) => s.state === "past" && s.date));
  const pastTotal = segmentCounts?.logbook ?? allShowsUnfiltered.filter((s) => s.state === "past").length;
  const summary = isUpcoming
    ? upcomingTotal === 0
      ? "Nothing upcoming."
      : `${upcomingTotal} upcoming: ${ticketedCount} with tickets, ${watchingCount} watching.`
    : pastTotal === 0
      ? "No past shows yet."
      : `${plural(pastTotal, "show")}${pastYears.length > 0 ? ` since ${pastYears[pastYears.length - 1]}` : ""}.`;

  function renderHeader() {
    // Stats is past-context only. Calendar lives on both sides.
    const modes: ViewMode[] = isUpcoming ? ["list", "calendar"] : ["list", "calendar", "stats"];
    const segments: { view: ShowsView; label: string; count?: number }[] = [
      { view: "upcoming", label: "Upcoming", count: segmentCounts?.upcoming },
      { view: "past", label: "Past", count: segmentCounts?.logbook },
    ];
    const activeView: ShowsView = isUpcoming ? "upcoming" : "past";

    return (
      <header className="sl-head">
        <div>
          <h1 className="sl-head__title">Shows</h1>
          <p className="sl-head__summary">{summary}</p>
        </div>
        <div className="sl-head__controls">
          <div
            className="sl-seg"
            role="group"
            aria-label="Upcoming or past shows"
            data-testid="shows-segment"
          >
            {segments.map(({ view, label, count }) => {
              const active = view === activeView;
              return (
                <button
                  key={view}
                  type="button"
                  className="sl-seg__btn"
                  aria-pressed={active}
                  onClick={() => {
                    if (!active) onViewChange?.(view);
                  }}
                >
                  {label}
                  {count !== undefined && <span className="sl-seg__count">{count}</span>}
                </button>
              );
            })}
          </div>
          <div className="sl-head__tools">
            <div className="sl-seg" role="group" aria-label="View">
              {modes.map((m) => (
                <button
                  key={m}
                  type="button"
                  className="sl-seg__btn"
                  aria-pressed={m === viewMode}
                  data-testid={`shows-view-${m}`}
                  onClick={() => setViewMode(m)}
                >
                  {VIEW_LABELS[m]}
                </button>
              ))}
            </div>
            <div className="sl-import">
              <button
                type="button"
                ref={importTriggerRef}
                className="dbk-chip"
                onClick={() => setImportOpen((open) => !open)}
                aria-haspopup="menu"
                aria-expanded={importOpen}
                data-testid="import-trigger"
              >
                <Download size={20} aria-hidden="true" />
                Import
                <ChevronDown className="sl-import__chev" aria-hidden="true" />
              </button>
              {importOpen && (
                <>
                  <div
                    role="presentation"
                    className="sl-import__scrim"
                    onClick={() => setImportOpen(false)}
                  />
                  <div ref={importMenuRef} className="sl-import__menu dbk-float">
                    <div className="sl-import__label" aria-hidden="true">
                      Import from
                    </div>
                    <div role="menu" aria-label="Import shows">
                    {importSources.map(({ source, label, desc, icon }) => (
                      <button
                        key={source}
                        type="button"
                        role="menuitem"
                        data-testid={`import-${source}`}
                        className="sl-import__item"
                        onClick={() => {
                          // Focus the trigger first so the dialog returns
                          // focus there on close (this item unmounts).
                          importTriggerRef.current?.focus();
                          setImportOpen(false);
                          scan.openModal(source);
                        }}
                      >
                        <span className="sl-import__icon">{icon}</span>
                        <span>
                          <span className="sl-import__name">{label}</span>
                          <span className="sl-import__desc">{desc}</span>
                        </span>
                      </button>
                    ))}
                    {forwardingAvailable && (
                      <Link
                        role="menuitem"
                        href="/preferences#email-forwarding"
                        data-testid="import-email"
                        className="sl-import__item"
                        onClick={() => setImportOpen(false)}
                      >
                        <span className="sl-import__icon">
                          <Forward size={18} aria-hidden="true" />
                        </span>
                        <span>
                          <span className="sl-import__name">Email forwarding</span>
                          <span className="sl-import__desc">Forward ticket emails to a private address</span>
                        </span>
                      </Link>
                    )}
                    </div>
                    {/* Touch sheet only (hidden from 600 up, where Escape and
                        clicking outside close the dropdown). */}
                    <button
                      type="button"
                      className="sl-import__cancel"
                      onClick={() => {
                        setImportOpen(false);
                        importTriggerRef.current?.focus();
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>
    );
  }

  // ---------------------------------------------------------------------------
  // List
  // ---------------------------------------------------------------------------

  function renderEmpty() {
    if (searchQuery.trim() !== "") {
      // A search matched nothing: say so and offer a one-tap clear, not the
      // onboarding message (which would wrongly imply an empty logbook).
      return (
        <section className="sl-empty">
          <span className="sl-empty__mark" aria-hidden="true">
            <Search size={32} />
          </span>
          <h2 className="sl-empty__title">No matches</h2>
          <p className="sl-empty__body">
            No {isUpcoming ? "upcoming" : "past"} shows match “{searchQuery.trim()}”.
          </p>
          <div className="sl-empty__actions empty-state__action">
            <Button variant="soft" onClick={() => setSearchQuery("")}>
              Clear search
            </Button>
          </div>
        </section>
      );
    }
    // Upcoming leans on Discover; Past leans on the importers.
    return (
      <section className="sl-empty">
        <span className="sl-empty__mark" aria-hidden="true">
          <Ticket size={32} />
        </span>
        <h2 className="sl-empty__title">{labels.emptyTitle}</h2>
        <p className="sl-empty__body">{labels.emptyBody}</p>
        <div className="sl-empty__actions empty-state__action">
          {isUpcoming ? (
            <Button variant="ink" href="/discover">
              Find shows in Discover
            </Button>
          ) : (
            <>
              <Button
                variant="ink"
                icon={<Image src="/google-g.svg" alt="" width={18} height={18} />}
                onClick={() => scan.openModal("gmail")}
              >
                Gmail
              </Button>
              <Button
                variant="soft"
                icon={<Mail aria-hidden="true" />}
                onClick={() => scan.openModal("setlistfm")}
              >
                setlist.fm
              </Button>
            </>
          )}
          <Button variant="accent" href="/add" icon={<Plus aria-hidden="true" />}>
            {isUpcoming ? "Add a show" : "Add a past show"}
          </Button>
        </div>
      </section>
    );
  }

  function renderTools() {
    return (
      <div className="sl-tools">
        <label className="sl-search">
          <Search size={20} aria-hidden="true" />
          <input
            type="search"
            className="sl-search__input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && searchQuery !== "") {
                e.preventDefault();
                setSearchQuery("");
              }
            }}
            placeholder="Search shows, artists, venues…"
            aria-label="Search shows, artists, venues…"
            data-testid="shows-search-input"
          />
          {searchQuery !== "" && (
            <button
              type="button"
              className="sl-search__clear"
              aria-label="Clear search"
              data-testid="shows-search-input-clear"
              onClick={() => setSearchQuery("")}
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </label>
        <span className="sl-sort">
          <span className="sl-sort__label" aria-hidden="true">
            {sortOptions.find((o) => o.value === `${sort.field}:${sort.dir}`)?.label ??
              sortOptions[0]?.label}
          </span>
          <ChevronDown className="sl-sort__chev" aria-hidden="true" />
          <select
            className="sl-sort__select"
            data-testid="shows-sort"
            aria-label="Sort"
            value={`${sort.field}:${sort.dir}`}
            onChange={(e) => {
              const [field, dir] = e.target.value.split(":") as [SortField, "asc" | "desc"];
              setSort({ field, dir });
            }}
          >
            {sortOptions.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </span>
      </div>
    );
  }

  function renderList() {
    if (filteredShows.length === 0) return renderEmpty();

    // Month headings only read right when the list is in date order.
    const byDate = sort.field === "date";
    const groups = byDate
      ? groupByMonth(pagedShows)
      : [{ key: "all", label: "", items: pagedShows }];

    return (
      <>
        <div className="sl-list">
          {groups.map((g) => (
            <section key={g.key} className="sl-month" aria-label={g.label || undefined}>
              {g.label && <h2 className="sl-month__title">{g.label}</h2>}
              <div className="sl-rows">
                {g.items.map((show) => (
                  <ShowsListRow
                    key={show.id}
                    show={show}
                    compact={compact}
                    today={today}
                    menu={buildMenuItems(show)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>

        {/* Watched shows with no date yet: typically a multi-night run the
            user hasn't picked a night for. Upcoming only. */}
        {isUpcoming && dateTbdShows.length > 0 && (
          <section className="sl-tbd" data-testid="date-tbd-rail">
            <h2 className="sl-tbd__title">
              Date to be announced <span className="sl-tbd__count">{dateTbdShows.length}</span>
            </h2>
            <div className="sl-tbd__items">
              {dateTbdShows.map((s) => (
                <Link key={s.id} href={`/shows/${s.id}`} className="dbk-chip sl-tbd__chip">
                  {getHeadliner(s)}
                  <span className="dbk-chip__count">{SHOW_STATE_LABELS.watching}</span>
                </Link>
              ))}
            </div>
            <p className="sl-tbd__note">Shows you’re watching with no date yet wait here.</p>
          </section>
        )}

        {totalPages > 1 && (
          <div className="sl-pager">
            <PaginationFooter
              currentPage={currentPage}
              totalPages={totalPages}
              pageSize={PAGE_SIZE}
              totalItems={filteredShows.length}
              itemLabel="shows"
              onPageChange={setCurrentPage}
            />
          </div>
        )}
      </>
    );
  }

  // ---------------------------------------------------------------------------
  // Page
  // ---------------------------------------------------------------------------

  return (
    <div className="sl">
      {renderHeader()}

      {forwardedPending > 0 && (
        <Link href="/preferences#email-forwarding" className="sl-notice" data-testid="forwarded-notice">
          <Mail size={18} aria-hidden="true" />
          <span>
            {forwardedPending === 1
              ? "1 forwarded email is waiting for review"
              : `${forwardedPending} forwarded emails are waiting for review`}
          </span>
          <span className="sl-notice__cta">Review</span>
        </Link>
      )}

      {/* Filters and search: one bar, pinned under 900 (shows-list.css). */}
      {viewMode !== "stats" && (
        <div className="sl-bar">
          <FilterBar
            isLogbook={isLogbook}
            yearButtons={yearButtons}
            selectedYear={selectedYear}
            onSelectYear={setSelectedYear}
            upcomingFilter={upcomingFilter}
            onUpcomingFilterChange={setUpcomingFilter}
            upcomingCounts={
              isUpcoming
                ? { all: ticketedCount + watchingCount, ticketed: ticketedCount, watching: watchingCount }
                : undefined
            }
            selectedKind={selectedKind}
            onSelectKind={setSelectedKind}
          />
          {viewMode === "list" && renderTools()}
        </div>
      )}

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
        />
      )}
      {viewMode === "calendar" && <PrivateCalendarEntry />}
      {viewMode === "stats" && (
        <StatsView
          shows={allShowsUnfiltered}
          timeframe={statsTimeframe}
          onTimeframeChange={setStatsTimeframe}
        />
      )}

      {/* Row menu: the watching → ticketed modal and delete confirm. */}
      {showContextMenuPortal}

      {/* Bulk import dialog: Gmail and setlist.fm share it. */}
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
              // The mutation surfaces its own toast via the global tRPC
              // error wrapper; keep the dialog up so the user can retry
              // without losing the held token.
            }
          }}
        />
      ) : null}
    </div>
  );
}
