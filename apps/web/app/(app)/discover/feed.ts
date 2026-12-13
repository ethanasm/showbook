/**
 * The Discover feed: one list built from the four per-source queries.
 *
 * Discover used to render each source behind its own tab (New for you /
 * Followed venues / Followed artists / Followed regions). The page now unions
 * them client-side into a single feed, deduped by announcement id, with a
 * reason per row and a "New" flag for rows in today's digest snapshot. Kept
 * free of React so it can be unit-tested under node:test.
 */

import { isPointInRegion } from "@showbook/shared";

export type FeedReason = "venue" | "artist" | "region";

/** Display order, and the order a multi-reason row picks its label from. */
export const FEED_REASON_ORDER: FeedReason[] = ["venue", "artist", "region"];

export const FEED_REASON_LABELS: Record<FeedReason, string> = {
  venue: "Venue you follow",
  artist: "Artist you follow",
  region: "Near you",
};

export type FeedFilter = "all" | "new" | "venues" | "artists" | "near-you";

export const FEED_FILTERS: { key: FeedFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "new", label: "New" },
  { key: "venues", label: "Venues" },
  { key: "artists", label: "Artists" },
  { key: "near-you", label: "Near you" },
];

/**
 * Map a `?tab=` value onto a filter chip. Accepts the old tab names so links
 * from before the merge keep working: the daily-digest email links
 * `?tab=digest`, the Spotify importer redirects to `?tab=artists`, and the
 * Home get-started hub links `?tab=regions`.
 */
export function filterFromParam(param: string | null): FeedFilter {
  switch (param) {
    case "new":
    case "digest":
      return "new";
    case "venues":
      return "venues";
    case "artists":
      return "artists";
    case "near-you":
    case "regions":
      return "near-you";
    default:
      return "all";
  }
}

/** The `?tab=` value written back to the URL for a filter (null = none). */
export function paramForFilter(filter: FeedFilter): string | null {
  return filter === "all" ? null : filter;
}

type FeedSource = {
  id: string;
  showDate: string;
  reason?: string | null;
  onSaleSoon?: boolean;
};

export type FeedEntry<T> = T & {
  reasons: FeedReason[];
  isNew: boolean;
};

function isFeedReason(value: unknown): value is FeedReason {
  return value === "venue" || value === "artist" || value === "region";
}

/**
 * The date a row sorts on: its show date, clamped to today. A multi-night
 * run's `showDate` is its first night, which can be in the past while the run
 * is still going; the server feeds order by `GREATEST(show_date,
 * CURRENT_DATE)` (#697) so an in-progress run sorts with today's shows
 * instead of pinning to the top. The client sort mirrors that.
 */
export function effectiveShowDate(showDate: string, today: string): string {
  return showDate < today ? today : showDate;
}

/** Today as a `YYYY-MM-DD` string in the browser's local timezone. */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Union the per-source feeds into one list, deduped by announcement id.
 *
 * Reasons come from the live feeds (followed venues → venue, followed
 * artists → artist, nearby regions → region). A digest row that is no longer
 * in any live feed (e.g. it fell outside a feed's page cap) is still shown,
 * labelled with the reason the digest snapshot stored. Rows in the digest get
 * `isNew`, and inherit its `onSaleSoon` flag.
 *
 * Output is sorted soonest first by `effectiveShowDate`, ties broken by id,
 * which matches the server feeds' ORDER BY.
 */
/**
 * The last date the merged feed is complete through, or null if nothing was
 * cut off.
 *
 * Each source is fetched with a cap (100 rows for followed venues and
 * artists, a per-region cap for Near you). Past a capped source's last row,
 * the merged feed would keep going with the other sources only, so in "All"
 * the followed rows would silently stop partway down. Pass one group per
 * source (or per region) that hit its cap; the cutoff is the earliest of
 * their last dates.
 */
export function feedCutoff(
  cappedGroups: readonly (readonly { showDate: string }[])[],
  today: string,
): string | null {
  let cutoff: string | null = null;
  for (const group of cappedGroups) {
    if (group.length === 0) continue;
    let last = effectiveShowDate(group[0].showDate, today);
    for (const item of group) {
      const d = effectiveShowDate(item.showDate, today);
      if (d > last) last = d;
    }
    if (cutoff === null || last < cutoff) cutoff = last;
  }
  return cutoff;
}

export function buildDiscoverFeed<T extends FeedSource>(
  sources: {
    venue?: readonly T[];
    artist?: readonly T[];
    region?: readonly T[];
    digest?: readonly T[];
  },
  today: string,
  cutoff: string | null = null,
): FeedEntry<T>[] {
  const byId = new Map<string, FeedEntry<T>>();

  const add = (items: readonly T[] | undefined, reason: FeedReason) => {
    for (const item of items ?? []) {
      const existing = byId.get(item.id);
      if (existing) {
        if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
      } else {
        byId.set(item.id, { ...item, reasons: [reason], isNew: false });
      }
    }
  };
  add(sources.venue, "venue");
  add(sources.artist, "artist");
  add(sources.region, "region");

  for (const item of sources.digest ?? []) {
    const existing = byId.get(item.id);
    if (existing) {
      existing.isNew = true;
      if (item.onSaleSoon) existing.onSaleSoon = true;
    } else {
      byId.set(item.id, {
        ...item,
        reasons: isFeedReason(item.reason) ? [item.reason] : [],
        isNew: true,
      });
    }
  }

  const entries = [...byId.values()].filter(
    (entry) => cutoff === null || effectiveShowDate(entry.showDate, today) <= cutoff,
  );
  for (const entry of entries) {
    entry.reasons.sort(
      (a, b) => FEED_REASON_ORDER.indexOf(a) - FEED_REASON_ORDER.indexOf(b),
    );
  }
  return entries.sort((a, b) => {
    const da = effectiveShowDate(a.showDate, today);
    const db = effectiveShowDate(b.showDate, today);
    if (da !== db) return da < db ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

export function matchesFilter(
  entry: { reasons: FeedReason[]; isNew: boolean },
  filter: FeedFilter,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "new":
      return entry.isNew;
    case "venues":
      return entry.reasons.includes("venue");
    case "artists":
      return entry.reasons.includes("artist");
    case "near-you":
      return entry.reasons.includes("region");
  }
}

const FILTER_REASON: Partial<Record<FeedFilter, FeedReason>> = {
  venues: "venue",
  artists: "artist",
  "near-you": "region",
};

/**
 * Reasons in the order a row should show them under `filter`: the reason
 * the active chip is about leads (so a venue-and-artist row reads "Artist
 * you follow" under Artists), the rest keep the default order.
 */
export function reasonsForFilter(
  reasons: readonly FeedReason[],
  filter: FeedFilter,
): FeedReason[] {
  const lead = FILTER_REASON[filter];
  if (!lead || !reasons.includes(lead)) return [...reasons];
  return [lead, ...reasons.filter((r) => r !== lead)];
}

export function countByFilter(
  entries: readonly { reasons: FeedReason[]; isNew: boolean }[],
): Record<FeedFilter, number> {
  const counts: Record<FeedFilter, number> = {
    all: 0,
    new: 0,
    venues: 0,
    artists: 0,
    "near-you": 0,
  };
  for (const entry of entries) {
    for (const { key } of FEED_FILTERS) {
      if (matchesFilter(entry, key)) counts[key]++;
    }
  }
  return counts;
}

// ── Near you, one region at a time ──

type RegionTagged = { id: string; regionId?: string | null };
type NearbyRow = RegionTagged & {
  venue?: { latitude?: number | null; longitude?: number | null } | null;
};
type FollowedRegion = { id: string; latitude: number; longitude: number; radiusMiles: number };

/**
 * Announcement id → every followed region its venue falls in, with the same
 * box the server uses to build Near you. Regions overlap (Brooklyn sits
 * inside New York), and a region chip means "shows in this region", so a
 * row belongs to each region that holds it. The server's own `regionId`
 * picks just one (the smallest, for paging), and is the fallback for a row
 * whose venue has no coordinates.
 *
 * Keyed by id because a deduped feed entry keeps the fields of whichever
 * source added it first: a row also from a followed artist has the artist
 * feed's venue, without coordinates.
 */
export function regionsByAnnouncement(
  items: readonly NearbyRow[] | undefined,
  regions: readonly FollowedRegion[],
): Map<string, string[]> {
  const byId = new Map<string, string[]>();
  for (const item of items ?? []) {
    const lat = item.venue?.latitude;
    const lng = item.venue?.longitude;
    const ids =
      lat != null && lng != null
        ? regions.filter((r) => isPointInRegion(lat, lng, r)).map((r) => r.id)
        : [];
    if (ids.length === 0 && item.regionId) ids.push(item.regionId);
    if (ids.length > 0) byId.set(item.id, ids);
  }
  return byId;
}

/** The regions a Near you row is in; a digest-only row falls back to its own field. */
export function regionsOf(
  entry: RegionTagged,
  memberships: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  return memberships.get(entry.id) ?? (entry.regionId ? [entry.regionId] : []);
}

/** Near you rows per region id. Overlapping regions both count a shared row. */
export function countByRegion(
  entries: readonly (RegionTagged & { reasons: FeedReason[] })[],
  memberships: ReadonlyMap<string, readonly string[]>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (!entry.reasons.includes("region")) continue;
    for (const regionId of regionsOf(entry, memberships)) {
      counts.set(regionId, (counts.get(regionId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Chip labels: the city name, plus the radius when two followed regions
 * share a city (a 10 mi and a 50 mi circle round the same place).
 */
export function regionLabels(
  regions: readonly { id: string; cityName: string; radiusMiles: number }[],
): Map<string, string> {
  const perCity = new Map<string, number>();
  for (const r of regions) {
    const key = r.cityName.trim().toLowerCase();
    perCity.set(key, (perCity.get(key) ?? 0) + 1);
  }
  return new Map(
    regions.map((r) => [
      r.id,
      (perCity.get(r.cityName.trim().toLowerCase()) ?? 0) > 1
        ? `${r.cityName.trim()} · ${r.radiusMiles} mi`
        : r.cityName.trim(),
    ]),
  );
}

/** A `?region=` value, kept only when it names a followed region. */
export function regionFromParam(
  param: string | null,
  regionIds: readonly string[],
): string | null {
  return param && regionIds.includes(param) ? param : null;
}
