/**
 * Copy and status logic for the Datebook Me, Following and Admin screens
 * (plan Task 4.7). Kept in lib/ so it sits inside the mobile coverage gate;
 * the screens under app/ are layout only.
 */

export type ConnectionState = 'loading' | 'connected' | 'disconnected';

/**
 * Second line of a music service's row. A service that is switched off says
 * so instead of its connection, which is kept but shown nowhere.
 */
export function musicServiceDetail(on: boolean, connection: ConnectionState): string {
  if (!on) return 'Off, hidden everywhere';
  return { loading: 'Checking…', connected: 'Connected', disconnected: 'Not connected' }[
    connection
  ];
}

/** Second line of the AI assistants row. `apps` is undefined while it loads. */
export function assistantsDetail(
  online: boolean,
  apps: readonly { clientName: string }[] | undefined,
): string {
  if (!online && !apps) return 'Available when online';
  if (!apps) return 'Checking…';
  if (apps.length === 0) return 'None connected';
  return apps.length === 1 ? `${apps[0]!.clientName} is connected` : `${apps.length} connected`;
}

export type SetlistSpoilers = 'style_default' | 'always_blur' | 'never_blur';

export const SPOILER_OPTIONS: { value: SetlistSpoilers; label: string }[] = [
  { value: 'style_default', label: 'Auto' },
  { value: 'always_blur', label: 'Hide' },
  { value: 'never_blur', label: 'Show' },
];

/** A followed region's second line. */
export function regionDetail(region: { radiusMiles: number; active: boolean }): string {
  return region.active
    ? `Within ${region.radiusMiles} miles`
    : `Paused · within ${region.radiusMiles} miles`;
}

/** The sign-out question. Unsent changes stay for the same account. */
export function signOutMessage(pending: number): string {
  if (pending === 0) return 'Are you sure you want to sign out?';
  const changes =
    pending === 1 ? "1 change hasn't synced yet. It stays" : `${pending} changes haven't synced yet. They stay`;
  return `${changes} on this phone and will sync when you sign back in to this account.`;
}

/** Second line of the Offline copy row: unsent changes first, then its age. */
export function offlineCopyDetail(input: {
  online: boolean;
  /** Changes made offline that have not reached the server. */
  pending: number;
  /** A sync is running, started here or by reconnecting. */
  syncing: boolean;
  lastWarmupAt: number | null;
  now?: number;
}): string {
  if (input.syncing) return 'Syncing now…';
  if (input.pending > 0) {
    return `${input.pending} change${input.pending === 1 ? '' : 's'} waiting to send`;
  }
  return syncDetail(input.online, input.lastWarmupAt, input.now);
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
  return lastWarmupAt ? `Updated ${formatRelative(lastWarmupAt, now)}` : 'Not saved on this phone yet';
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
