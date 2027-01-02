/**
 * The Discover feed, shared by web and mobile: one list built from the four
 * per-source queries, and the filters over it.
 *
 * The clients union the queries into a single feed, deduped by announcement
 * id, with a reason per row and a "New" flag for rows in today's digest
 * snapshot. The Venue, Artist and Region menus then narrow it. Kept free of
 * React so it can be unit-tested under node:test.
 */

import { isPointInRegion, regionBbox } from './utils/regions';

export type FeedReason = 'venue' | 'artist' | 'region';

/** Display order, and the order a multi-reason row picks its label from. */
export const FEED_REASON_ORDER: FeedReason[] = ['venue', 'artist', 'region'];

export const FEED_REASON_LABELS: Record<FeedReason, string> = {
  venue: 'Venue you follow',
  artist: 'Artist you follow',
  region: 'Near you',
};

type Billed = {
  headlinerPerformerId?: string | null;
  supportPerformerIds?: readonly string[] | null;
};

type FeedSource = {
  id: string;
  showDate: string;
  reason?: string | null;
  onSaleSoon?: boolean;
  venue?: { id: string; latitude?: number | null; longitude?: number | null } | null;
} & Billed;

type FollowedRegion = { id: string; latitude: number; longitude: number; radiusMiles: number };

/** The followed regions a venue's coordinates fall in, by the server's own box. */
function regionsAt(
  venue: { latitude?: number | null; longitude?: number | null } | null | undefined,
  regions: readonly FollowedRegion[],
): string[] {
  const lat = venue?.latitude;
  const lng = venue?.longitude;
  if (lat == null || lng == null) return [];
  return regions.filter((region) => isPointInRegion(lat, lng, region)).map((region) => region.id);
}

export type FeedEntry<T> = T & {
  reasons: FeedReason[];
  isNew: boolean;
};

function isFeedReason(value: unknown): value is FeedReason {
  return value === 'venue' || value === 'artist' || value === 'region';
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

/** First and last night when an announcement is a run, null for a one-off. */
export function runDates(a: {
  runStartDate?: string | null;
  runEndDate?: string | null;
}): { start: string; end: string } | null {
  return a.runStartDate && a.runEndDate && a.runStartDate !== a.runEndDate
    ? { start: a.runStartDate, end: a.runEndDate }
    : null;
}

/** Whether a ticket link goes to Ticketmaster, rather than a venue's own site. */
export function isTicketmasterUrl(url: string | null | undefined): boolean {
  try {
    return /(^|\.)ticketmaster\.[a-z.]+$/i.test(new URL(url ?? '').hostname);
  } catch {
    return false;
  }
}

/** Today as a `YYYY-MM-DD` string in the browser's local timezone. */
export function localToday(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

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
    let last = effectiveShowDate(group[0]!.showDate, today);
    for (const item of group) {
      const d = effectiveShowDate(item.showDate, today);
      if (d > last) last = d;
    }
    if (cutoff === null || last < cutoff) cutoff = last;
  }
  return cutoff;
}

/** Everyone on the bill, headliner first. */
function billedIds(entry: Billed): string[] {
  return [entry.headlinerPerformerId, ...(entry.supportPerformerIds ?? [])].filter(
    (id): id is string => !!id,
  );
}

/**
 * Union the per-source feeds into one list, deduped by announcement id.
 *
 * Reasons come from the live feeds (followed venues → venue, followed
 * artists → artist, nearby regions → region). A digest row that is no longer
 * in any live feed (e.g. it fell outside a feed's page cap) is still shown,
 * labelled with the reason the digest snapshot stored, unless `follows` says
 * the user has since dropped whatever put it there. Rows in the digest get
 * `isNew`, and inherit its `onSaleSoon` flag.
 *
 * `follows` also fills in reasons the capped feeds miss: a followed venue's
 * shows past the venue feed's cap still arrive through a region, and must
 * count as that venue's. Leave a list out while it is loading.
 *
 * Output is sorted soonest first by `effectiveShowDate`, ties broken by id,
 * which matches the server feeds' ORDER BY.
 */
export function buildDiscoverFeed<T extends FeedSource>(
  sources: {
    venue?: readonly T[];
    artist?: readonly T[];
    region?: readonly T[];
    digest?: readonly T[];
  },
  today: string,
  follows: {
    venueIds?: ReadonlySet<string>;
    performerIds?: ReadonlySet<string>;
    regions?: readonly FollowedRegion[];
  } = {},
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
  add(sources.venue, 'venue');
  add(sources.artist, 'artist');
  add(sources.region, 'region');

  const live: Record<FeedReason, (entry: T) => boolean | undefined> = {
    venue: (entry) => (entry.venue ? follows.venueIds?.has(entry.venue.id) : undefined),
    artist: (entry) =>
      follows.performerIds && billedIds(entry).some((id) => follows.performerIds!.has(id)),
    region: (entry) =>
      follows.regions && entry.venue?.latitude != null
        ? regionsAt(entry.venue, follows.regions).length > 0
        : undefined,
  };

  for (const item of sources.digest ?? []) {
    const existing = byId.get(item.id);
    if (existing) {
      existing.isNew = true;
      if (item.onSaleSoon) existing.onSaleSoon = true;
      continue;
    }
    const stored = isFeedReason(item.reason) ? item.reason : null;
    const reasons = stored && live[stored](item) !== false ? [stored] : [];
    // Unfollowed since the digest went out, and nothing else holds it.
    if (stored && reasons.length === 0 && !FEED_REASON_ORDER.some((key) => live[key](item))) {
      continue;
    }
    byId.set(item.id, { ...item, reasons, isNew: true });
  }

  const entries = [...byId.values()];
  for (const entry of entries) {
    for (const reason of FEED_REASON_ORDER) {
      if (!entry.reasons.includes(reason) && live[reason](entry)) entry.reasons.push(reason);
    }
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

// ── Which regions a show is in ──

type RegionTagged = { id: string; regionId?: string | null };
type NearbyRow = RegionTagged & {
  venue?: { latitude?: number | null; longitude?: number | null } | null;
};
/**
 * Announcement id → every followed region its venue falls in, with the same
 * box the server uses to build Near you. Regions overlap (Brooklyn sits
 * inside New York), and a region chip means "shows in this region", so a
 * row belongs to each region that holds it. The server's own `regionId`
 * picks just one (the smallest, for paging), and is the fallback for a row
 * whose venue has no coordinates.
 *
 * Pass every row on screen, not just the nearby feed's: a followed artist's
 * show in the region counts even when it is past the region's own cap.
 */
export function regionsByAnnouncement(
  items: readonly NearbyRow[] | undefined,
  regions: readonly FollowedRegion[],
): Map<string, string[]> {
  const byId = new Map<string, string[]>();
  for (const item of items ?? []) {
    const ids = regionsAt(item.venue, regions);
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

// ── The Venue, Artist and Region menus ──

export type FacetKey = 'venues' | 'artists' | 'regions';
export const FACET_KEYS: readonly FacetKey[] = ['venues', 'artists', 'regions'];

/** null: not filtered. "any": everything of that kind the user follows. */
export type Facet = null | 'any' | readonly string[];

/** Picks inside one menu widen the list; the menus and New narrow each other. */
export type DiscoverSelection = { newOnly: boolean } & Record<FacetKey, Facet>;

export const EMPTY_SELECTION: DiscoverSelection = {
  newOnly: false,
  venues: null,
  artists: null,
  regions: null,
};

export function isEmptySelection(selection: DiscoverSelection): boolean {
  return !selection.newOnly && FACET_KEYS.every((key) => selection[key] === null);
}

/** How many filters are in use: New, and each menu with a pick in it. */
export function activeFilterCount(selection: DiscoverSelection): number {
  return (selection.newOnly ? 1 : 0) + FACET_KEYS.filter((key) => selection[key] !== null).length;
}

/** Tick or untick one entry. Unticking the last one turns the menu off. */
export function toggleFacetId(facet: Facet, id: string): Facet {
  if (!Array.isArray(facet)) return [id];
  const next = facet.includes(id)
    ? facet.filter((other: string) => other !== id)
    : [...facet, id];
  return next.length > 0 ? next : null;
}

/** Drop picks the user no longer follows. Returns the same object if none. */
export function keepFollowed(
  selection: DiscoverSelection,
  followed: Partial<Record<FacetKey, ReadonlySet<string>>>,
): DiscoverSelection {
  let next = selection;
  for (const key of FACET_KEYS) {
    const facet = selection[key];
    const known = followed[key];
    if (!known || !Array.isArray(facet)) continue;
    const kept = facet.filter((id: string) => known.has(id));
    if (kept.length !== facet.length) {
      next = { ...next, [key]: kept.length > 0 ? kept : null };
    }
  }
  return next;
}

const FACET_PARAM: Record<FacetKey, string> = {
  venues: 'venue',
  artists: 'artist',
  regions: 'region',
};

function facetFromParam(value: string | null): Facet {
  if (!value) return null;
  if (value === 'any') return 'any';
  const ids = [...new Set(value.split(',').filter(Boolean))];
  return ids.length > 0 ? ids : null;
}

/**
 * Read the filters from a link: `?tab=new`, and `?venue=`, `?artist=`,
 * `?region=` with "any" or comma-separated ids. The older `?tab=` names keep
 * working: the daily-digest email links `?tab=digest`, the Spotify importer
 * redirects to `?tab=artists`, and the Home get-started hub links
 * `?tab=regions`.
 */
export function selectionFromParams(
  get: (name: string) => string | null,
): DiscoverSelection {
  const tab = get('tab');
  return {
    newOnly: tab === 'new' || tab === 'digest',
    venues: facetFromParam(get('venue')) ?? (tab === 'venues' ? 'any' : null),
    artists: facetFromParam(get('artist')) ?? (tab === 'artists' ? 'any' : null),
    regions:
      facetFromParam(get('region')) ??
      (tab === 'regions' || tab === 'near-you' ? 'any' : null),
  };
}

/** Write the filters into a link's query, leaving its other params alone. */
export function writeSelectionParams(
  params: Pick<URLSearchParams, 'set' | 'delete'>,
  selection: DiscoverSelection,
): void {
  if (selection.newOnly) params.set('tab', 'new');
  else params.delete('tab');
  for (const key of FACET_KEYS) {
    const facet = selection[key];
    if (facet === null) params.delete(FACET_PARAM[key]);
    else params.set(FACET_PARAM[key], facet === 'any' ? 'any' : facet.join(','));
  }
}

type SelectableEntry = RegionTagged &
  Billed & {
    reasons: readonly FeedReason[];
    isNew: boolean;
    venue?: { id: string } | null;
  };
type Memberships = ReadonlyMap<string, readonly string[]>;

const FACET_REASON: Record<FacetKey, FeedReason> = {
  venues: 'venue',
  artists: 'artist',
  regions: 'region',
};

/** The ids of one kind a show counts under. */
function facetIds(
  entry: SelectableEntry,
  key: FacetKey,
  memberships: Memberships,
): readonly string[] {
  if (key === 'venues') return entry.venue ? [entry.venue.id] : [];
  if (key === 'artists') return billedIds(entry);
  return regionsOf(entry, memberships);
}

function matchesFacet(
  entry: SelectableEntry,
  key: FacetKey,
  facet: Facet,
  memberships: Memberships,
): boolean {
  if (facet === null) return true;
  if (facet === 'any') return entry.reasons.includes(FACET_REASON[key]);
  return facetIds(entry, key, memberships).some((id) => facet.includes(id));
}

export function matchesSelection(
  entry: SelectableEntry,
  selection: DiscoverSelection,
  memberships: Memberships,
): boolean {
  return (
    (!selection.newOnly || entry.isNew) &&
    FACET_KEYS.every((key) => matchesFacet(entry, key, selection[key], memberships))
  );
}

/**
 * Where each source stops, or null when it isn't cut off (see feedCutoff).
 * `regions` holds only the regions that are cut off (see regionCutoffs).
 */
export type FeedCutoffs = {
  venues: string | null;
  artists: string | null;
  regions: ReadonlyMap<string, string>;
};

/**
 * Region id → the date its shows are complete through, for each region the
 * nearby feed cut off.
 *
 * The server files a show under the smallest region holding it and caps each
 * region separately. So a region is also cut off where a smaller capped one
 * overlaps it (New York loses Brooklyn's later shows), while an unrelated
 * capped region leaves it alone.
 */
export function regionCutoffs(
  items: readonly { showDate: string; regionId?: string | null }[],
  cappedIds: readonly string[],
  regions: readonly FollowedRegion[],
  today: string,
): Map<string, string> {
  const capped = regions.flatMap((region) => {
    if (!cappedIds.includes(region.id)) return [];
    const date = feedCutoff([items.filter((item) => item.regionId === region.id)], today);
    return date === null ? [] : [{ region, date }];
  });
  const cutoffs = new Map<string, string>();
  for (const region of regions) {
    const date = earliest(
      capped
        .filter(
          (other) =>
            other.region.id === region.id ||
            (other.region.radiusMiles <= region.radiusMiles && overlap(other.region, region)),
        )
        .map((other) => other.date),
    );
    if (date !== null) cutoffs.set(region.id, date);
  }
  return cutoffs;
}

function overlap(a: FollowedRegion, b: FollowedRegion): boolean {
  const x = regionBbox(a);
  const y = regionBbox(b);
  return (
    x.minLat <= y.maxLat && y.minLat <= x.maxLat && x.minLng <= y.maxLng && y.minLng <= x.maxLng
  );
}

/**
 * How far a list is complete, and whether to trim it there.
 *
 * New is never cut: the digest is a whole snapshot. Picking venues or
 * artists keeps every matching show we have, since most arrive through a
 * region even past their own feed's cap, so the date is a note for the rest.
 * A show matching several menus is in each of their feeds, so the list is
 * complete as far as the longest one goes. Regions alone stop where the
 * picked regions do. Otherwise the union stops at the earliest cap, or it
 * would silently lose one source partway down.
 */
export function selectionCutoff(
  selection: DiscoverSelection,
  cutoffs: FeedCutoffs,
): { date: string | null; trim: boolean } {
  if (selection.newOnly) return { date: null, trim: false };
  const picked = selection.regions;
  const regions = earliest(
    Array.isArray(picked)
      ? picked.map((id: string) => cutoffs.regions.get(id) ?? null)
      : [...cutoffs.regions.values()],
  );
  const matched = (['venues', 'artists'] as const).filter((key) => selection[key] !== null);
  if (matched.length > 0) {
    const dates = matched.map((key) => cutoffs[key]);
    if (picked !== null) dates.push(regions);
    return { date: dates.includes(null) ? null : latest(dates), trim: false };
  }
  if (picked !== null) return { date: regions, trim: true };
  return { date: earliest([cutoffs.venues, cutoffs.artists, regions]), trim: true };
}

/** The line under a list that a cap cut short, or null when it is whole. */
export function cutoffNote(
  { date, trim }: { date: string | null; trim: boolean },
  format: (date: string) => string,
): string | null {
  if (date === null) return null;
  return trim
    ? `Showing shows through ${format(date)}. Later ones appear as these pass.`
    : `Some shows after ${format(date)} may be missing. They appear as earlier ones pass.`;
}

function latest(dates: readonly (string | null)[]): string | null {
  return dates.reduce(
    (max, date) => (date !== null && (max === null || date > max) ? date : max),
    null,
  );
}

function earliest(dates: readonly (string | null)[]): string | null {
  return dates.reduce(
    (min, date) => (date !== null && (min === null || date < min) ? date : min),
    null,
  );
}

type DatedEntry = SelectableEntry & { showDate: string };

/** The shows a selection leaves, in the order given. */
export function applySelection<T extends DatedEntry>(
  entries: readonly T[],
  selection: DiscoverSelection,
  memberships: Memberships,
  cutoffs: FeedCutoffs,
  today: string,
): T[] {
  const { date, trim } = selectionCutoff(selection, cutoffs);
  return entries.filter(
    (entry) =>
      (!trim || date === null || effectiveShowDate(entry.showDate, today) <= date) &&
      matchesSelection(entry, selection, memberships),
  );
}

/**
 * What each row of one menu would show if it were the only pick there, with
 * New and the other menus left as they are.
 */
export function facetCounts(
  entries: readonly DatedEntry[],
  selection: DiscoverSelection,
  key: FacetKey,
  memberships: Memberships,
  cutoffs: FeedCutoffs,
  today: string,
): { any: number; byId: Map<string, number> } {
  // The cutoff is the one that picking just that row would get: regions each
  // stop at their own date, and the other menus don't depend on the pick.
  const limits = new Map<string, string | null>();
  const limitFor = (id: string): string | null => {
    let limit = limits.get(id);
    if (limit === undefined) {
      const { date, trim } = selectionCutoff(
        { ...selection, [key]: id === 'any' ? 'any' : [id] },
        cutoffs,
      );
      limit = trim ? date : null;
      limits.set(id, limit);
    }
    return limit;
  };
  const others = { ...selection, [key]: null };
  const byId = new Map<string, number>();
  let any = 0;
  for (const entry of entries) {
    if (!matchesSelection(entry, others, memberships)) continue;
    const date = effectiveShowDate(entry.showDate, today);
    const within = (id: string): boolean => {
      const limit = limitFor(id);
      return limit === null || date <= limit;
    };
    if (entry.reasons.includes(FACET_REASON[key]) && within('any')) any++;
    for (const id of new Set(facetIds(entry, key, memberships))) {
      if (within(id)) byId.set(id, (byId.get(id) ?? 0) + 1);
    }
  }
  return { any, byId };
}

/**
 * Reasons in the order a row should show them: the ones the active menus
 * are about lead (so a venue-and-artist row reads "Artist you follow" under
 * an artist filter), the rest keep the default order.
 */
export function reasonsForSelection(
  reasons: readonly FeedReason[],
  selection: DiscoverSelection,
): readonly FeedReason[] {
  const active = new Set(
    FACET_KEYS.filter((key) => selection[key] !== null).map((key) => FACET_REASON[key]),
  );
  // Nothing to reorder: keep the array, so a memoized row stays put.
  if (reasons.every((reason, i) => i === 0 || !active.has(reason) || active.has(reasons[i - 1]!))) {
    return reasons;
  }
  return [
    ...reasons.filter((reason) => active.has(reason)),
    ...reasons.filter((reason) => !active.has(reason)),
  ];
}

export const FACET_COPY: Record<
  FacetKey,
  { one: string; article: string; many: string; chip: string; any: string; preposition: string; anyPhrase: string }
> = {
  venues: {
    one: 'venue',
    article: 'a',
    many: 'venues',
    chip: 'Venue',
    any: 'Any venue I follow',
    preposition: 'at',
    anyPhrase: 'at venues you follow',
  },
  artists: {
    one: 'artist',
    article: 'an',
    many: 'artists',
    chip: 'Artist',
    any: 'Any artist I follow',
    preposition: 'with',
    anyPhrase: 'with artists you follow',
  },
  regions: {
    one: 'region',
    article: 'a',
    many: 'regions',
    chip: 'Region',
    any: 'Any region I follow',
    preposition: 'near',
    anyPhrase: 'near you',
  },
};

type NameOf = (key: FacetKey, id: string) => string | undefined;

/** What a menu's chip reads: its kind, the one pick's name, or how many. */
export function facetChipLabel(key: FacetKey, facet: Facet, nameOf: NameOf): string {
  const copy = FACET_COPY[key];
  if (facet === null) return copy.chip;
  if (facet === 'any') return `My ${copy.many}`;
  if (facet.length === 1) return nameOf(key, facet[0]!) ?? `1 ${copy.one}`;
  return `${facet.length} ${copy.many}`;
}

/** "at Punch Line with Radiohead near San Francisco"; empty when unfiltered. */
export function describeSelection(selection: DiscoverSelection, nameOf: NameOf): string {
  return FACET_KEYS.flatMap((key) => {
    const facet = selection[key];
    const copy = FACET_COPY[key];
    if (facet === null) return [];
    if (facet === 'any') return [copy.anyPhrase];
    const names = facet.map((id) => nameOf(key, id));
    return names.length <= 2 && names.every((name) => name !== undefined)
      ? [`${copy.preposition} ${names.join(' or ')}`]
      : [`${copy.preposition} ${facet.length} ${facet.length === 1 ? copy.one : copy.many}`];
  }).join(' ');
}

/**
 * What each client asks the followed-venue and followed-artist feeds for.
 * High enough that a heavy follower's whole feed loads, so the counts are
 * real totals; `upcomingCount` says "+" for the rare one that is cut off.
 */
export const DISCOVER_FEED_LIMIT = 1000;

/** "230 upcoming", or "1000+ upcoming" when a feed had more than it sent. */
export function upcomingCount(count: number, cutoffDate: string | null): string {
  return `${count}${cutoffDate === null ? '' : '+'} upcoming`;
}

/** "7 shows at Punch Line", "1 new show near you". */
export function selectionSummary(
  count: number,
  selection: DiscoverSelection,
  nameOf: NameOf,
): string {
  return [
    count,
    selection.newOnly ? 'new' : '',
    count === 1 ? 'show' : 'shows',
    describeSelection(selection, nameOf),
  ]
    .filter((part) => part !== '')
    .join(' ');
}

/**
 * Menu rows for venues and artists: most shows first, then by name, so the
 * ones worth picking are on top. Regions keep the order they were followed.
 */
export function sortFacetOptions<T extends { label: string; count: number }>(
  options: readonly T[],
): T[] {
  return [...options].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
