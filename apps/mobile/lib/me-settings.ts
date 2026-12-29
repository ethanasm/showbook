/**
 * Copy and status logic for the Datebook Me, Regions and Admin screens
 * (plan Task 4.7). Kept in lib/ so it sits inside the mobile coverage gate;
 * the screens under app/ are layout only.
 */

export type IntegrationId =
  | 'gmail'
  | 'ticketmaster'
  | 'google-places'
  | 'spotify'
  | 'apple-music'
  | 'wikidata';

export const BUILTIN_INTEGRATION_IDS: readonly IntegrationId[] = [
  'ticketmaster',
  'google-places',
  'wikidata',
];

export function isBuiltInIntegration(id: string): boolean {
  return (BUILTIN_INTEGRATION_IDS as readonly string[]).includes(id);
}

export type ConnectionStatus =
  | { status: 'loading' }
  | { status: 'disconnected' }
  | { status: 'connected'; displayName: string | null };

/**
 * Trailing status text for a user integration row. Built-in rows show a
 * "Connected" tag instead, so they return null here.
 *  - Gmail is a one-time inbox scan, not a persistent connection, so
 *    "Not connected" would misread as broken.
 */
export function integrationStatus(id: IntegrationId, connection: ConnectionStatus): string | null {
  if (isBuiltInIntegration(id)) return null;
  if (id === 'gmail') return 'One-time import';
  if (connection.status === 'loading') return 'Checking…';
  if (connection.status === 'disconnected') return 'Not connected';
  return connection.displayName ? `Connected as ${connection.displayName}` : 'Connected';
}

export interface RegionSummaryInput {
  cityName: string;
  radiusMiles: number;
}

/**
 * Region row detail. One region: "City · 40mi". Several: the first plus
 * "+N more", so the row reads as plural. None: a prompt to add one.
 */
export function regionSummary(regions: readonly RegionSummaryInput[]): string {
  const first = regions[0];
  if (!first) return 'Tap to add your first region';
  const head = `${first.cityName} · ${first.radiusMiles}mi`;
  return regions.length <= 1 ? head : `${head} · +${regions.length - 1} more`;
}

/** "3 of 5 regions" counter on the Regions screen. */
export function regionCounter(count: number, max: number): string {
  return `${count} of ${max} regions`;
}

/** Region row second line: radius plus active / paused state. */
export function regionDetail(region: { radiusMiles: number; active: boolean }): string {
  return region.active
    ? `Within ${region.radiusMiles} miles`
    : `Paused · within ${region.radiusMiles} miles`;
}

export function pendingLabel(count: number): string {
  if (count === 0) return 'No changes pending';
  return `${count} change${count === 1 ? '' : 's'} pending`;
}

export function pendingDetail(count: number, syncing: boolean): string {
  if (syncing) return 'Syncing now…';
  return count === 0 ? 'All caught up' : 'Tap to review or retry';
}

export function formatRelative(then: number, now: number = Date.now()): string {
  const diffMs = now - then;
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'just now';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function syncDetail(
  online: boolean,
  lastWarmupAt: number | null,
  now: number = Date.now(),
): string {
  if (!online) return 'Connect to a network to sync';
  return lastWarmupAt ? `Last synced ${formatRelative(lastWarmupAt, now)}` : 'Never synced';
}

/** Up to two initials for the profile card avatar. */
export function profileInitials(user: { name?: string | null; email?: string | null } | null): string {
  const name = user?.name?.trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    const letters = parts.length > 1 ? parts[0]![0]! + parts[parts.length - 1]![0]! : parts[0]![0]!;
    return letters.toUpperCase();
  }
  const email = user?.email?.trim();
  return email ? email[0]!.toUpperCase() : '?';
}

export function profileSubtitle(email: string | null | undefined): string {
  return email ? `Signed in as ${email}` : 'Signed in';
}

/**
 * Admin job groups, matching the three sections of the web /admin page
 * (`apps/web/app/(app)/admin/View.client.tsx`). Order within a group
 * follows the web page too.
 */
export const ADMIN_GROUPS = [
  {
    title: 'Venue maintenance',
    ids: ['venue-coordinates', 'prune-orphans', 'venue-ticketmaster', 'setlist-retry', 'show-ticket-urls'],
  },
  {
    title: 'Performer enrichment',
    ids: ['performer-mbids', 'performer-ticketmaster', 'performer-spotify', 'performer-wikidata'],
  },
  {
    title: 'Setlist corpus',
    ids: ['corpus-fill', 'corpus-refresh'],
  },
] as const;

/**
 * Splits admin actions into the web page's groups. An action missing from
 * every group lands in a trailing "Other" group, so a trigger added to
 * AdminSection without a group still renders.
 */
export function groupAdminActions<T extends { id: string }>(
  actions: readonly T[],
): { title: string; actions: T[] }[] {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const used = new Set<string>();
  const groups = ADMIN_GROUPS.map((g) => ({
    title: g.title,
    actions: g.ids.flatMap((id) => {
      const a = byId.get(id);
      if (!a) return [];
      used.add(id);
      return [a];
    }),
  })).filter((g) => g.actions.length > 0);
  const rest = actions.filter((a) => !used.has(a.id));
  return rest.length ? [...groups, { title: 'Other', actions: rest }] : groups;
}

/**
 * Screen-reader label for a settings row: its label, then the trailing value
 * and the detail line, as a sighted user reads them ("Spotify, Connected").
 * The row is one accessible element, so anything not in this label is lost.
 */
export function settingsRowAccessibilityLabel(
  label: string,
  value?: string | null,
  detail?: string | null,
): string {
  return [label, value, detail]
    .map((part) => (part ?? '').replace(/\s*\n\s*/g, ', ').trim())
    .filter(Boolean)
    .join(', ');
}
