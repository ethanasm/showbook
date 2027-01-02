"use client";

import {
  useEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Tooltip,
  ZoomControl,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { trpc } from "@/lib/trpc";
import { useIsDemo } from "@/lib/demo-context";
import { venuePhotoSrc } from "@/lib/venue-photo-fetch";
import { useWidthClass } from "@/lib/useWidthClass";
import { type Attendance, countsAsSeen, effectiveShowState, offMapNote, type StagePlace } from "@showbook/shared";
import {
  Button,
  Chip,
  EmptyState,
  RemoteImage,
  Tag,
  useTheme,
  type ShowKind,
} from "@/components/design-system";
import { Check, ChevronDown, Download, Plus, X } from "lucide-react";
import { KIND_LABELS } from "@/lib/kind-icons";
import {
  cycleDetent,
  nearestDetent,
  pinRadius,
  SHEET_MEDIUM_INSET_PX,
  SHEET_TOP_GAP_PX,
  stepDetent,
  type SheetDetent,
} from "@/lib/map-sheet";
import "./map.css";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PIN_KINDS = ["concert", "theatre", "comedy", "festival"] as const;

const KINDS = [
  { k: "all", label: "All kinds" },
  { k: "concert", label: "Concert" },
  { k: "theatre", label: "Theatre" },
  { k: "comedy", label: "Comedy" },
  { k: "festival", label: "Festival" },
] as const;

// Which layer of shows the map plots. `all` / `past` / `upcoming` split the
// user's own logbook by show state (`all` is the whole logbook, labelled
// "My shows" in the UI); `discoverable` swaps in the announcements that
// power the three Discover tabs (followed venues / artists / regions).
type MapMode = "all" | "past" | "upcoming" | "discoverable";

const MODES = [
  { m: "all", label: "My shows" },
  { m: "past", label: "Past" },
  { m: "upcoming", label: "Upcoming" },
  { m: "discoverable", label: "Discoverable" },
] as const satisfies ReadonlyArray<{ m: MapMode; label: string }>;

const MODE_DESCRIPTIONS: Record<MapMode, string> = {
  all: "Every show you've logged",
  past: "Shows you've been to",
  upcoming: "Upcoming shows you're going to",
  discoverable: "Shows to discover near you",
};

// Esri canvas tiles need no key (CARTO's keyless basemaps started serving an
// "API KEY REQUIRED" placeholder). Light and dark follow the app theme.
// Real imagery stops at z16, so Leaflet upscales past that.
const TILES = {
  light: {
    base: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    labels:
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
  },
  dark: {
    base: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    labels:
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
  },
} as const;

// Common row shape across `shows.listForMap` (logbook) and
// `discover.mapFeed` (announcements) so one venue-grouping path serves both.
interface MapShowRow {
  id: string;
  kind: string;
  state: string;
  attendance?: Attendance | null;
  ticketStatus?: string | null;
  date: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number | null;
  venue: {
    id: string;
    name: string;
    city: string;
    stateRegion: string | null;
    latitude: number | null;
    longitude: number | null;
    photoUrl: string | null;
    googlePlaceId: string | null;
  } | null;
  /** Another stage than the venue's own, so the show has no coordinates. */
  place?: StagePlace | null;
  headlinerName: string | null;
  headlinerId: string | null;
  headlinerImageUrl: string | null;
}

interface ViewPreset {
  label: string;
  center: [number, number];
  zoom: number;
}

/**
 * Map a saved region's radius (miles) to a Leaflet zoom level so the focus
 * button frames the followed area at the same scale a user would expect:
 * radius 10mi → zoom 11 (city), 25mi → 10, 50mi → 9, 100mi → 8.
 */
function zoomForRadius(miles: number): number {
  const safe = Math.max(miles, 1);
  return Math.max(3, Math.min(13, Math.round(11 - Math.log2(safe / 10))));
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface VenueShowData {
  id: string;
  kind: ShowKind;
  state: string;
  date: string;
  headliner: string;
  headlinerId: string | null;
  seat: string | null;
  pricePaid: string | null;
  ticketCount: number;
}

interface VenueGroup {
  venueId: string;
  name: string;
  city: string;
  photoUrl: string | null;
  googlePlaceId: string | null;
  latitude: number;
  longitude: number;
  shows: VenueShowData[];
  kindBreakdown: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getMostCommonKind(breakdown: Record<string, number>): string {
  let maxKind = "concert";
  let maxCount = 0;
  for (const [kind, count] of Object.entries(breakdown)) {
    if (count > maxCount) {
      maxCount = count;
      maxKind = kind;
    }
  }
  return maxKind;
}

function pinKind(kind: string): string {
  return (PIN_KINDS as readonly string[]).includes(kind) ? kind : "unknown";
}

function formatVisitDate(dateStr: string) {
  return new Date(dateStr + "T00:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

// ---------------------------------------------------------------------------
// Leaflet controllers
// ---------------------------------------------------------------------------

function FitBounds({ venues }: { venues: VenueGroup[] }) {
  const map = useMap();

  useEffect(() => {
    if (venues.length === 0) return;
    if (venues.length === 1) {
      map.setView([venues[0].latitude, venues[0].longitude], 14);
      return;
    }
    const bounds = L.latLngBounds(
      venues.map((v) => [v.latitude, v.longitude] as [number, number])
    );
    map.fitBounds(bounds, { padding: [50, 50] });
  }, [venues, map]);

  return null;
}

function MapViewChanger({
  center,
  zoom,
}: {
  center: [number, number];
  zoom: number;
}) {
  const map = useMap();

  useEffect(() => {
    map.setView(center, zoom);
  }, [center, zoom, map]);

  return null;
}

// Deep-link flyTo controller: flies to a venue when it becomes available
function FlyToVenue({ venueId, venues }: { venueId: string | null; venues: VenueGroup[] }) {
  const map = useMap();
  const didFly = useRef(false);

  useEffect(() => {
    if (!venueId || didFly.current) return;
    const venue = venues.find((v) => v.venueId === venueId);
    if (!venue) return;
    map.flyTo([venue.latitude, venue.longitude], 14);
    didFly.current = true;
  }, [venueId, venues, map]);

  return null;
}

// ---------------------------------------------------------------------------
// Export menu
// ---------------------------------------------------------------------------

function downloadBlob(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function ExportMenu({ venues, offMap }: { venues: VenueGroup[]; offMap: MapShowRow[] }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: Event) => {
      if (!rootRef.current?.contains(e.target as Node)) close(false);
    };
    // Capture phase: Leaflet's zoom control stops mousedown from bubbling.
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("touchstart", onDown, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("touchstart", onDown, true);
    };
  }, [open, close]);

  // The shows on the map, and those on a stage it has no pin for.
  const exported = useMemo(
    () => [
      ...venues.flatMap((g) =>
        g.shows.map((s) => ({
          date: s.date, kind: s.kind as string, headliner: s.headliner, venue: g.name, city: g.city,
          latitude: g.latitude as number | null, longitude: g.longitude as number | null,
          seat: s.seat, pricePaid: s.pricePaid, ticketCount: s.ticketCount, state: s.state,
        }))
      ),
      ...offMap.map((s) => ({
        date: s.date ?? "", kind: s.kind, headliner: s.headlinerName ?? "Unknown Artist", venue: s.place!.name, city: s.venue?.city ?? "",
        latitude: null, longitude: null,
        seat: s.seat, pricePaid: s.pricePaid, ticketCount: s.ticketCount ?? 1, state: s.state,
      })),
    ],
    [venues, offMap],
  );

  const escapeCSV = (val: string) => `"${val.replace(/"/g, '""')}"`;

  const exportCSV = useCallback(() => {
    const headers = ["Date", "Kind", "Headliner", "Venue", "City", "Seat", "Price Paid", "Tickets", "State"];
    const rows = exported.map((s) => [s.date, s.kind, s.headliner, s.venue, s.city, s.seat ?? "", s.pricePaid ?? "", String(s.ticketCount), s.state]);
    const csv = [headers, ...rows].map((r) => r.map((c) => escapeCSV(c)).join(",")).join("\n");
    downloadBlob(csv, "showbook-export.csv", "text/csv");
    close(true);
  }, [exported, close]);

  const exportJSON = useCallback(() => {
    downloadBlob(JSON.stringify(exported, null, 2), "showbook-export.json", "application/json");
    close(true);
  }, [exported, close]);

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []
    );
    const idx = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") {
      close(true);
    } else if (e.key === "ArrowDown") go(idx + 1);
    else if (e.key === "ArrowUp") go(idx - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
  }

  return (
    <div ref={rootRef} className="map-export">
      <button
        ref={buttonRef}
        type="button"
        className="dbk-chip map-export__btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Download size={20} aria-hidden="true" />
        Export
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Export"
          className="dbk-pop dbk-float map-export__menu"
          onKeyDown={onMenuKeyDown}
        >
          <button type="button" role="menuitem" className="dbk-pop__item" onClick={exportCSV}>
            Export as CSV
            <span className="dbk-pop__hint">Spreadsheet</span>
          </button>
          <button type="button" role="menuitem" className="dbk-pop__item" onClick={exportJSON}>
            Export as JSON
            <span className="dbk-pop__hint">With coordinates</span>
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

function YearSelect({
  year,
  setYear,
  years,
}: {
  year: string;
  setYear: (y: string) => void;
  years: string[];
}) {
  return (
    <label className="map-year">
      <span className="sr-only">Year</span>
      <span className="map-year__label" aria-hidden="true">
        {year}
      </span>
      <ChevronDown size={16} aria-hidden="true" className="map-year__chevron" />
      <select
        className="map-year__select"
        value={year}
        onChange={(e) => setYear(e.target.value)}
      >
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </label>
  );
}

function Filters({
  mode,
  setMode,
  year,
  setYear,
  kind,
  setKind,
  years,
  yearInFilters,
}: {
  mode: MapMode;
  setMode: (m: MapMode) => void;
  year: string;
  setYear: (y: string) => void;
  kind: string;
  setKind: (k: string) => void;
  years: string[];
  yearInFilters: boolean;
}) {
  // One row. Under 900 it scrolls sideways instead of wrapping, so each
  // control keeps its place when the year list changes length.
  return (
    <div className="map-filters">
      <div className="dbk-seg map-seg" role="group" aria-label="Show layer">
        {MODES.map(({ m, label }) => (
          <button
            key={m}
            type="button"
            className={`map-seg__btn${m === mode ? " map-seg__btn--on" : ""}`}
            aria-pressed={m === mode}
            onClick={() => setMode(m)}
          >
            {label}
          </button>
        ))}
      </div>
      <span className="map-filters__rule" aria-hidden="true" />
      <div className="map-filters__kinds" role="group" aria-label="Kind">
        {KINDS.map(({ k, label }) => (
          <Chip key={k} selected={k === kind} onClick={() => setKind(k)}>
            {label}
          </Chip>
        ))}
      </div>
      {yearInFilters && <YearSelect year={year} setYear={setYear} years={years} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Map overlays
// ---------------------------------------------------------------------------

function MapLegend() {
  return (
    <div className="dbk-float map-legend" aria-label="Map key" role="note">
      {PIN_KINDS.map((k) => (
        <span key={k} className="map-legend__item">
          <span className={`map-legend__dot map-legend__dot--${k}`} aria-hidden="true" />
          {KIND_LABELS[k]}
        </span>
      ))}
      <span className="map-legend__note">Bigger circle, more shows</span>
    </div>
  );
}

function RegionPresets({
  presets,
  activeView,
  setActiveView,
}: {
  presets: ViewPreset[];
  activeView: number;
  setActiveView: (i: number) => void;
}) {
  if (presets.length === 0) return null;
  return (
    <div className="map-presets" role="group" aria-label="Jump to a followed region">
      {presets.map((v, i) => (
        <button
          key={v.label}
          type="button"
          className={`dbk-chip dbk-float map-presets__btn${
            i === activeView ? " dbk-chip--on" : ""
          }`}
          aria-pressed={i === activeView}
          onClick={() => setActiveView(i)}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Venue inspector: a floating panel from 900 up, a bottom sheet with three
// detents below.
// ---------------------------------------------------------------------------

function VenueInspector({
  venue,
  onClose,
  mode,
}: {
  venue: VenueGroup;
  onClose: () => void;
  mode: MapMode;
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { data: followedVenues } = trpc.venues.followed.useQuery();
  const rootRef = useRef<HTMLElement>(null);
  const [detent, setDetent] = useState<SheetDetent>("half");
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const drag = useRef<{ startY: number; startH: number; lastH: number; moved: boolean } | null>(
    null,
  );
  // A mouse drag ends in a click on the handle, and that click must not also
  // cycle. Touch drags and cancelled pointers fire no click, so the flag is
  // cleared on the next task rather than by the click that may never come.
  const justDragged = useRef(false);
  const isDemo = useIsDemo();
  const sheetInset = useWidthClass() === "medium" ? SHEET_MEDIUM_INSET_PX : SHEET_TOP_GAP_PX;

  const isFollowed = useMemo(
    () => followedVenues?.some((v) => v.id === venue.venueId) ?? false,
    [followedVenues, venue.venueId]
  );

  const followMutation = trpc.venues.follow.useMutation({
    meta: { successToast: "Following venue" },
    onSuccess: () => {
      utils.venues.followed.invalidate();
      utils.discover.followedFeed.invalidate();
      utils.discover.nearbyFeed.invalidate();
    },
  });

  const unfollowMutation = trpc.venues.unfollow.useMutation({
    meta: { successToast: "Unfollowed venue" },
    onSuccess: () => {
      utils.venues.followed.invalidate();
      utils.discover.followedFeed.invalidate();
      utils.discover.nearbyFeed.invalidate();
    },
  });

  const handleFollowToggle = useCallback(() => {
    if (isFollowed) {
      unfollowMutation.mutate({ venueId: venue.venueId });
    } else {
      followMutation.mutate({ venueId: venue.venueId });
    }
  }, [isFollowed, venue.venueId, followMutation, unfollowMutation]);

  const isMutating = followMutation.isPending || unfollowMutation.isPending;

  const uniqueArtists = useMemo(() => {
    const set = new Set(venue.shows.map((s) => s.headliner));
    return set.size;
  }, [venue.shows]);

  const totalSpent = useMemo(() => {
    return venue.shows.reduce((sum, s) => {
      return sum + (s.pricePaid ? parseFloat(s.pricePaid) : 0);
    }, 0);
  }, [venue.shows]);

  const firstYear = useMemo(() => {
    if (venue.shows.length === 0) return "";
    const sorted = [...venue.shows].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
    return new Date(sorted[0].date + "T00:00:00").getFullYear().toString();
  }, [venue.shows]);

  // Past visits read newest-first; upcoming / discoverable shows read
  // soonest-first so the next thing to happen sits at the top. The whole
  // logbook (`all`) reads chronologically, oldest first (matches mobile).
  const sortedShows = useMemo(() => {
    const copy = [...venue.shows];
    copy.sort((a, b) =>
      mode === "past"
        ? new Date(b.date).getTime() - new Date(a.date).getTime()
        : new Date(a.date).getTime() - new Date(b.date).getTime()
    );
    return copy;
  }, [venue.shows, mode]);

  const areaHeight = () =>
    rootRef.current?.parentElement?.getBoundingClientRect().height ?? 0;

  function onHandlePointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const h = rootRef.current?.getBoundingClientRect().height ?? 0;
    drag.current = { startY: e.clientY, startH: h, lastH: h, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function onHandlePointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dy) < 6) return;
    d.moved = true;
    d.lastH = Math.max(96, Math.min(areaHeight(), d.startH - dy));
    setDragHeight(d.lastH);
  }

  // Also runs on pointercancel and lostpointercapture, so a drag can never be
  // left half-finished with the sheet following the pointer.
  function onHandlePointerUp() {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    justDragged.current = true;
    window.setTimeout(() => {
      justDragged.current = false;
    }, 0);
    setDragHeight(null);
    setDetent(nearestDetent(d.lastH, areaHeight(), sheetInset));
  }

  function onHandleKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setDetent((d) => stepDetent(d, 1));
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setDetent((d) => stepDetent(d, -1));
    }
  }

  const detentLabel = { peek: "minimised", half: "half height", full: "full height" }[detent];

  return (
    <aside
      ref={rootRef}
      className="dbk-float venue-inspector"
      aria-label="Selected venue"
      data-detent={detent}
      data-dragging={dragHeight !== null ? "true" : undefined}
      style={dragHeight !== null ? { height: dragHeight } : undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <button
        type="button"
        className="venue-inspector__handle"
        aria-label={`Resize venue panel, ${detentLabel}`}
        onClick={() => {
          if (justDragged.current) {
            justDragged.current = false;
            return;
          }
          setDetent((d) => cycleDetent(d));
        }}
        onKeyDown={onHandleKeyDown}
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
        onPointerCancel={onHandlePointerUp}
        onLostPointerCapture={onHandlePointerUp}
      >
        <span className="venue-inspector__grip" aria-hidden="true" />
      </button>

      <div className="venue-inspector__header">
        <div className="venue-inspector__photo">
          <RemoteImage
            src={venuePhotoSrc(
              {
                id: venue.venueId,
                photoUrl: venue.photoUrl,
                googlePlaceId: venue.googlePlaceId,
              },
              isDemo,
            )}
            alt={`${venue.name} venue photo`}
            kind="venue"
            name={venue.name}
            aspect="square"
            size="thumb"
          />
        </div>
        <div className="venue-inspector__heading">
          <div className="venue-inspector__label">Selected venue</div>
          <h2 className="venue-inspector__name">
            <Link href={`/venues/${venue.venueId}`} className="venue-inspector__name-link">
              {venue.name}
            </Link>
          </h2>
          <div className="venue-inspector__city">{venue.city}</div>
          <div className="venue-inspector__coords">
            {venue.latitude.toFixed(4)}&deg; N &middot;{" "}
            {Math.abs(venue.longitude).toFixed(4)}&deg;{" "}
            {venue.longitude >= 0 ? "E" : "W"}
          </div>
        </div>
        <button
          className="venue-inspector__close"
          onClick={onClose}
          type="button"
          aria-label="Close panel"
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <div className="venue-inspector__scroll">
        <div className="venue-inspector__stats">
          <div className="venue-inspector__stat">
            <div className="venue-inspector__stat-label">Shows</div>
            <div className="venue-inspector__stat-value">{venue.shows.length}</div>
            <div className="venue-inspector__stat-sub">since {firstYear}</div>
          </div>
          <div className="venue-inspector__stat">
            <div className="venue-inspector__stat-label">Artists</div>
            <div className="venue-inspector__stat-value">{uniqueArtists}</div>
            <div className="venue-inspector__stat-sub">unique</div>
          </div>
          <div className="venue-inspector__stat">
            <div className="venue-inspector__stat-label">Spent</div>
            <div className="venue-inspector__stat-value">
              ${Math.round(totalSpent).toLocaleString()}
            </div>
            <div className="venue-inspector__stat-sub">lifetime</div>
          </div>
        </div>

        <div className="venue-inspector__kindmix">
          <span className="venue-inspector__kindmix-label">Kind mix</span>
          {Object.entries(venue.kindBreakdown).map(([k, count]) => (
            <Tag key={k} tone={pinKind(k) as ShowKind}>
              {KIND_LABELS[k as keyof typeof KIND_LABELS] ?? k} {count}
            </Tag>
          ))}
        </div>

        <div className="venue-inspector__visits">
          <div className="venue-inspector__visits-header">
            <h3 className="venue-inspector__visits-title">
              {mode === "past" ? "All visits" : "Shows"}
            </h3>
            <span className="venue-inspector__visits-count">
              {venue.shows.length} &middot;{" "}
              {mode === "past"
                ? "newest first"
                : mode === "all"
                  ? "oldest first"
                  : "soonest first"}
            </span>
          </div>
          <ul className="venue-inspector__visits-list">
            {sortedShows.map((show) => (
              <li key={show.id} className="venue-inspector__visit-row">
                <span className="venue-inspector__visit-date">
                  {formatVisitDate(show.date)}
                </span>
                <span className="venue-inspector__visit-artist">
                  {show.headlinerId ? (
                    <Link href={`/artists/${show.headlinerId}`} className="venue-inspector__visit-link">
                      {show.headliner}
                    </Link>
                  ) : (
                    show.headliner
                  )}
                </span>
                <span className="venue-inspector__visit-seat">
                  {show.seat ? show.seat : "General"}
                </span>
                <span className="venue-inspector__visit-price">
                  {show.pricePaid
                    ? `$${Math.round(parseFloat(show.pricePaid) / (show.ticketCount || 1))}/ea`
                    : "--"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="venue-inspector__cta">
        <Button
          variant="soft"
          className="venue-inspector__cta-btn"
          onClick={handleFollowToggle}
          disabled={isMutating}
          icon={isFollowed ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
        >
          {isMutating ? "Saving…" : isFollowed ? "Following" : "Follow"}
        </Button>
        <Button
          variant="ink"
          className="venue-inspector__cta-btn"
          onClick={() => {
            const params = new URLSearchParams({
              timeframe: "past",
              venueName: venue.name,
              venueCity: venue.city,
            });
            router.push(`/add?${params.toString()}`);
          }}
        >
          Log a visit
        </Button>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Main MapView
// ---------------------------------------------------------------------------

export default function MapView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { resolved: theme } = useTheme();
  // The year picker sits at the end of the filter row where that row has
  // room (wide) or scrolls (compact); at medium and expanded it would wrap
  // alone onto a second line, so it joins Export in the header instead.
  const widthClass = useWidthClass();
  const yearInFilters = widthClass === "wide" || widthClass === "compact";
  const deepLinkVenueId = searchParams.get("venue");
  const [selectedVenueId, setSelectedVenueId] = useState<string | null>(deepLinkVenueId);
  // A link to one venue has to find it, whether its shows are past or upcoming.
  const [mode, setMode] = useState<MapMode>(deepLinkVenueId ? "all" : "past");
  const [yearFilter, setYearFilter] = useState("All time");
  const [kindFilter, setKindFilter] = useState("all");
  const [activeView, setActiveView] = useState<number | null>(null);

  const { data: loggedShows, isLoading } = trpc.shows.listForMap.useQuery();
  const { data: discoverableShows, isLoading: discoverableLoading } =
    trpc.discover.mapFeed.useQuery();
  const { data: prefs } = trpc.preferences.get.useQuery();

  // The active layer. `discoverable` swaps in the Discover announcements;
  // `all` is the whole personal logbook; `past` / `upcoming` split it by
  // show state (`past` vs. ticketed/watching).
  const shows = useMemo<MapShowRow[]>(() => {
    if (mode === "discoverable") {
      return (discoverableShows ?? []) as MapShowRow[];
    }
    // Effective state keeps the Past/Upcoming layers in step with Home and
    // the shows lists: a ticketed show counts as past from 4 AM the morning after.
    const logged = ((loggedShows ?? []) as MapShowRow[]).map((s) => ({
      ...s,
      state: effectiveShowState(s.state, s.date),
    }));
    if (mode === "all") return logged;
    return mode === "past"
      ? logged.filter((s) => s.state === "past" && countsAsSeen(s))
      : logged.filter((s) => s.state !== "past");
  }, [mode, loggedShows, discoverableShows]);

  // Switching layers resets the year filter — a year that exists in the
  // logbook rarely lines up with the future-only discoverable set — and
  // drops the open inspector, whose venue may not exist in the new layer.
  const handleModeChange = useCallback((next: MapMode) => {
    setMode(next);
    setYearFilter("All time");
    setSelectedVenueId(null);
  }, []);

  // The region focus chips are driven by the user's active followed
  // regions (max 5, enforced by `preferences.addRegion`). Inactive
  // regions stay out so the chips match what the discover feed and
  // daily digest already respect.
  const viewPresets = useMemo<ViewPreset[]>(() => {
    const regions = prefs?.regions ?? [];
    return regions
      .filter((r) => r.active)
      .map((r) => ({
        label: r.cityName,
        center: [r.latitude, r.longitude] as [number, number],
        zoom: zoomForRadius(r.radiusMiles),
      }));
  }, [prefs?.regions]);

  const yearOptions = useMemo(() => {
    if (!shows) return ["All time"];
    const yearSet = new Set<number>();
    for (const show of shows) {
      if (show.date) {
        yearSet.add(new Date(show.date + "T00:00:00").getFullYear());
      }
    }
    const sorted = Array.from(yearSet).sort((a, b) => b - a);
    return ["All time", ...sorted.map(String)];
  }, [shows]);

  // Build venue groups from shows
  const venueGroups = useMemo(() => {
    if (!shows) return [];

    const grouped = new Map<string, VenueGroup>();

    for (const show of shows) {
      const venue = show.venue;
      if (!venue || venue.latitude == null || venue.longitude == null) continue;
      // Watching shows from a multi-night run can have no committed date yet
      // — nothing to plot until the user picks a performance.
      if (!show.date) continue;

      const existing = grouped.get(venue.id);
      const showData: VenueShowData = {
        id: show.id,
        kind: show.kind as ShowKind,
        state: show.state,
        date: show.date,
        headliner: show.headlinerName ?? "Unknown Artist",
        headlinerId: show.headlinerId,
        seat: show.seat,
        pricePaid: show.pricePaid,
        ticketCount: show.ticketCount ?? 1,
      };

      if (existing) {
        existing.shows.push(showData);
        existing.kindBreakdown[show.kind] =
          (existing.kindBreakdown[show.kind] ?? 0) + 1;
      } else {
        grouped.set(venue.id, {
          venueId: venue.id,
          name: venue.name,
          city: venue.city,
          photoUrl: venue.photoUrl,
          googlePlaceId: venue.googlePlaceId,
          latitude: venue.latitude,
          longitude: venue.longitude,
          shows: [showData],
          kindBreakdown: { [show.kind]: 1 },
        });
      }
    }

    return Array.from(grouped.values());
  }, [shows]);

  // Apply filters
  const filteredVenues = useMemo(() => {
    return venueGroups
      .map((venue) => {
        let filtered = venue.shows;

        if (yearFilter !== "All time") {
          const yr = parseInt(yearFilter);
          filtered = filtered.filter((s) => {
            const showYear = new Date(s.date + "T00:00:00").getFullYear();
            return showYear === yr;
          });
        }

        if (kindFilter !== "all") {
          filtered = filtered.filter((s) => s.kind === kindFilter);
        }

        if (filtered.length === 0) return null;

        const kindBreakdown: Record<string, number> = {};
        for (const s of filtered) {
          kindBreakdown[s.kind] = (kindBreakdown[s.kind] ?? 0) + 1;
        }

        return {
          ...venue,
          shows: filtered,
          kindBreakdown,
        };
      })
      .filter(Boolean) as VenueGroup[];
  }, [venueGroups, yearFilter, kindFilter]);

  // Shows on a stage with no coordinates, by the same rules as the pins.
  const offMap = useMemo(
    () =>
      shows.filter(
        (s) =>
          s.place &&
          s.date &&
          (yearFilter === "All time" || s.date.startsWith(yearFilter)) &&
          (kindFilter === "all" || s.kind === kindFilter),
      ),
    [shows, yearFilter, kindFilter],
  );
  const offMapText = offMapNote(offMap);

  const totalShowCount = useMemo(
    () => filteredVenues.reduce((sum, v) => sum + v.shows.length, 0),
    [filteredVenues]
  );

  const unmappedCount = useMemo(() => {
    if (!shows) return 0;
    return shows.filter(
      // A venue lookup can't find a show that is on another stage.
      (s) =>
        !s.place &&
        (!s.venue?.latitude ||
          !s.venue?.longitude ||
          !s.venue?.stateRegion),
    ).length;
  }, [shows]);

  // Coordinate backfill is admin-only (see docs/GUARDRAILS.md "Admin-only mutations").
  // Non-admins still see the count of unmapped venues elsewhere; only the
  // operator sees / can trigger the action button.
  const amIAdmin = trpc.admin.amIAdmin.useQuery(undefined, { staleTime: 5 * 60_000 });
  const isAdmin = amIAdmin.data?.isAdmin ?? false;
  const backfillCoordinates = trpc.admin.backfillVenueCoordinates.useMutation();
  const utils = trpc.useUtils();
  const [backfilling, setBackfilling] = useState(false);

  const runBackfill = useCallback(async () => {
    setBackfilling(true);
    try {
      await backfillCoordinates.mutateAsync();
      await utils.shows.invalidate();
    } finally {
      setBackfilling(false);
    }
  }, [backfillCoordinates, utils]);

  const selectedVenue = useMemo(
    () => filteredVenues.find((v) => v.venueId === selectedVenueId) ?? null,
    [filteredVenues, selectedVenueId]
  );

  const defaultCenter: [number, number] = useMemo(() => {
    if (filteredVenues.length === 0) return [40.7128, -74.006];
    const avgLat =
      filteredVenues.reduce((sum, v) => sum + v.latitude, 0) /
      filteredVenues.length;
    const avgLng =
      filteredVenues.reduce((sum, v) => sum + v.longitude, 0) /
      filteredVenues.length;
    return [avgLat, avgLng];
  }, [filteredVenues]);

  if (isLoading) {
    return (
      <div className="map-loading">
        <h1 className="sr-only">Map</h1>
        <p>Loading your shows...</p>
      </div>
    );
  }

  const hasAnyData =
    (loggedShows?.length ?? 0) > 0 || (discoverableShows?.length ?? 0) > 0;

  // In-map hint shown when the *current* layer has nothing to plot but
  // another layer does — keeps the filters reachable so the user can
  // switch instead of being dropped onto the full-page empty state.
  let emptyHint: { title: string; body: string } | null = null;
  if (mode === "discoverable" && discoverableLoading && venueGroups.length === 0) {
    emptyHint = {
      title: "Loading discoverable shows…",
      body: "Pulling announcements from your follows.",
    };
  } else if (venueGroups.length === 0) {
    if (mode === "all") {
      emptyHint = {
        title: "No shows to map",
        body: "Shows you've logged at a venue land here.",
      };
    } else if (mode === "past") {
      emptyHint = {
        title: "No past shows to map",
        body: "Shows you've logged at a venue land here.",
      };
    } else if (mode === "upcoming") {
      emptyHint = {
        title: "No upcoming shows to map",
        body: "Shows you’re watching or have tickets for land here.",
      };
    } else {
      emptyHint = {
        title: "Nothing to discover yet",
        body: "Follow venues, artists, or regions to see announcements here.",
      };
    }
  } else if (filteredVenues.length === 0) {
    emptyHint = {
      title: "No venues match these filters",
      body: "Try a different year or kind.",
    };
  }

  // Full-page empty only when the user has nothing in *any* layer.
  if (!hasAnyData && !discoverableLoading) {
    return (
      <div className="map-empty">
        <h1 className="sr-only">Map</h1>
        <EmptyState
          kind="map"
          title="No mapped venues"
          body={unmappedCount > 0 ? "Some venues need coordinates before they can appear here." : "Add a show with a venue to see it on the map."}
          action={
            unmappedCount > 0 && isAdmin ? (
              <Button variant="ink" disabled={backfilling} onClick={runBackfill}>
                {backfilling ? "Geocoding..." : `Geocode ${plural(unmappedCount, "venue")}`}
              </Button>
            ) : (
              <Button variant="accent" icon={<Plus aria-hidden="true" />} onClick={() => router.push("/add")}>
                Add a Show
              </Button>
            )
          }
        />
      </div>
    );
  }

  const tiles = TILES[theme];

  return (
    <div className="map-page">
      <header className="map-head">
        <div className="map-head__text">
          <h1 className="map-head__title">Map</h1>
          <p className="map-head__sub">
            {MODE_DESCRIPTIONS[mode]}: {plural(filteredVenues.length, "venue")},{" "}
            {plural(totalShowCount, "show")}.
          </p>
          {offMapText && (
            <p className="map-head__sub" data-testid="map-off">
              {mode === "discoverable" ? (
                offMapText
              ) : (
                <Link href={offMap.length === 1 ? `/shows/${offMap[0]!.id}` : "/shows"} className="map-head__off">
                  {offMapText}
                </Link>
              )}
            </p>
          )}
        </div>
        <div className="map-head__actions">
          {!yearInFilters && (
            <YearSelect year={yearFilter} setYear={setYearFilter} years={yearOptions} />
          )}
          <ExportMenu venues={filteredVenues} offMap={offMap} />
        </div>
      </header>

      <Filters
        mode={mode}
        setMode={handleModeChange}
        year={yearFilter}
        setYear={setYearFilter}
        kind={kindFilter}
        setKind={setKindFilter}
        years={yearOptions}
        yearInFilters={yearInFilters}
      />

      {unmappedCount > 0 && isAdmin && (
        <div className="map-backfill-banner">
          <span className="map-backfill-banner__text">
            <b>{plural(unmappedCount, "show")}</b> {unmappedCount === 1 ? "is" : "are"} at
            venues without coordinates, so {unmappedCount === 1 ? "it is" : "they are"} not on the map.
          </span>
          <Button variant="soft" size="sm" disabled={backfilling} onClick={runBackfill}>
            {backfilling ? "Geocoding..." : "Geocode now"}
          </Button>
        </div>
      )}

      <div className={`map-area${selectedVenue ? " map-area--inspecting" : ""}`}>
        <MapContainer
          center={defaultCenter}
          zoom={12}
          className="map-leaflet"
          zoomControl={false}
        >
          <ZoomControl position="topright" />
          <TileLayer
            key={`base-${theme}`}
            attribution="Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors"
            url={tiles.base}
            maxNativeZoom={16}
            maxZoom={18}
          />
          <TileLayer key={`labels-${theme}`} url={tiles.labels} maxNativeZoom={16} maxZoom={18} />
          {activeView !== null && viewPresets[activeView] ? (
            <MapViewChanger
              center={viewPresets[activeView].center}
              zoom={viewPresets[activeView].zoom}
            />
          ) : (
            <FitBounds venues={filteredVenues} />
          )}
          {deepLinkVenueId && (
            <FlyToVenue venueId={deepLinkVenueId} venues={filteredVenues} />
          )}
          {[...filteredVenues]
            .sort(
              (a, b) =>
                Number(a.venueId === selectedVenueId) - Number(b.venueId === selectedVenueId),
            )
            .map((venue) => {
            const count = venue.shows.length;
            const r = pinRadius(count);
            const kind = pinKind(getMostCommonKind(venue.kindBreakdown));
            const isSelected = venue.venueId === selectedVenueId;
            // Leaflet reads a path's class only when it is created (from the
            // component props, not pathOptions), so the
            // key carries kind and selection to re-create the pin when
            // either changes. Colours come from CSS (see map.css).
            return [
              isSelected ? (
                <CircleMarker
                  key={`${venue.venueId}-halo`}
                  center={[venue.latitude, venue.longitude]}
                  radius={r + 4}
                  interactive={false}
                  className="map-pin-halo"
                  pathOptions={{ weight: 3, fill: false }}
                />
              ) : null,
              <CircleMarker
                key={`${venue.venueId}-${kind}-${isSelected ? "on" : "off"}`}
                center={[venue.latitude, venue.longitude]}
                radius={r}
                className={`map-pin map-pin--${kind}${isSelected ? " map-pin--on" : ""}`}
                pathOptions={{
                  weight: isSelected ? 4 : 3,
                  fillOpacity: 1,
                  opacity: 1,
                }}
                eventHandlers={{
                  click: () => setSelectedVenueId(venue.venueId),
                }}
              >
                {count >= 4 && (
                  <Tooltip permanent direction="center" className="map-circle-count">
                    {count}
                  </Tooltip>
                )}
              </CircleMarker>,
            ];
          })}
        </MapContainer>

        <RegionPresets
          presets={viewPresets}
          activeView={activeView ?? -1}
          setActiveView={setActiveView}
        />
        <MapLegend />

        {emptyHint && (
          <div className="map-area__empty">
            <div className="map-area__empty-title">{emptyHint.title}</div>
            <div className="map-area__empty-body">{emptyHint.body}</div>
          </div>
        )}

        {selectedVenue && (
          <VenueInspector
            key={selectedVenue.venueId}
            venue={selectedVenue}
            onClose={() => setSelectedVenueId(null)}
            mode={mode}
          />
        )}
      </div>
    </div>
  );
}
