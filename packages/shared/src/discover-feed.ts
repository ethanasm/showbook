/**
 * The Discover feed, shared by web and mobile: one list built from the four
 * per-source queries, and the filters over it.
 *
 * The clients union the queries into a single feed, deduped by announcement
 * id, with a reason per row and a "New" flag for rows in today's digest
 * snapshot. The Venue, Artist and Region menus then narrow it. Kept free of
 * React so it can be unit-tested under node:test.
 */

import { isPointInRegion } from './utils/regions';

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
  venue?: { id: string } | null;
} & Billed;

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
 * labelled with the reason the digest snapshot stored. Rows in the digest get
 * `isNew`, and inherit its `onSaleSoon` flag.
 *
 * `follows` fills in reasons the capped feeds miss: a followed venue's shows
 * past the venue feed's cap still arrive through a region, and must count as
 * that venue's.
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

  const entries = [...byId.values()];
  for (const entry of entries) {
    const venueId = entry.venue?.id;
    if (venueId && follows.venueIds?.has(venueId) && !entry.reasons.includes('venue')) {
      entry.reasons.push('venue');
    }
    if (
      !entry.reasons.includes('artist') &&
      billedIds(entry).some((id) => follows.performerIds?.has(id))
    ) {
      entry.reasons.push('artist');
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

/** Where each source stops, or null when it isn't cut off (see feedCutoff). */
export type FeedCutoffs = {
  venues: string | null;
  artists: string | null;
  regions: string | null;
};

/**
 * How far a list is complete, and whether to trim it there.
 *
 * Picking venues or artists keeps every matching show we have: most arrive
 * through a region even past their own feed's cap, so the date is a note
 * for the rest rather than a cut. Regions alone stop where the region feed
 * does. Otherwise the union stops at the earliest cap, or it would silently
 * lose one source partway down.
 */
export function selectionCutoff(
  selection: DiscoverSelection,
  cutoffs: FeedCutoffs,
): { date: string | null; trim: boolean } {
  const picked = (['venues', 'artists'] as const).filter((key) => selection[key] !== null);
  if (picked.length > 0) {
    return { date: earliest(picked.map((key) => cutoffs[key])), trim: false };
  }
  if (selection.regions !== null) return { date: cutoffs.regions, trim: true };
  return { date: earliest(Object.values(cutoffs)), trim: true };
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
  // "any" only stands in for "this menu is on", which decides the cutoff;
  // the individual rows don't need the matching reason.
  const { date, trim } = selectionCutoff({ ...selection, [key]: 'any' }, cutoffs);
  const others = { ...selection, [key]: null };
  const byId = new Map<string, number>();
  let any = 0;
  for (const entry of entries) {
    if (trim && date !== null && effectiveShowDate(entry.showDate, today) > date) continue;
    if (!matchesSelection(entry, others, memberships)) continue;
    if (entry.reasons.includes(FACET_REASON[key])) any++;
    for (const id of new Set(facetIds(entry, key, memberships))) {
      byId.set(id, (byId.get(id) ?? 0) + 1);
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
): FeedReason[] {
  const active = new Set(
    FACET_KEYS.filter((key) => selection[key] !== null).map((key) => FACET_REASON[key]),
  );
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
