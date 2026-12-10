/**
 * Me tab v2 — account, integrations, region, density/theme, activity, sign-out.
 *
 * Layout follows docs/design/hifi/prefs.jsx (PrefsMobile) within the limits of
 * what M2 actually exposes:
 *   - User card row (avatar circle + name + signed-in email)
 *   - INTEGRATIONS section: Gmail / Ticketmaster / Google Places.
 *     Tapping a row pushes /integrations/[id]. Ticketmaster + Google
 *     Places resolve to the "built-in" detail screen (app-wide API keys,
 *     always-on), Gmail falls back to the "manage from web" placeholder
 *     until a mobile OAuth bridge lands. See `useIntegrationStatus` below
 *     for the row-status branch.
 *   - CONNECTED APPS section: MCP clients (Claude etc.) the user approved
 *     on the web consent page, with Disconnect. See ConnectedAppsSection.
 *   - REGION section: tappable row that pushes /regions, which lists the
 *     full set of saved regions and exposes the same add / remove /
 *     toggle controls as web Preferences (capped at 5 per user via
 *     `preferences.addRegion`).
 *   - APPEARANCE section: Theme (Light / Dark / System) + Density
 *     (Comfortable / Compact). Theme is a device-local preference;
 *     Density writes the server-synced `preferences.compactMode` (the
 *     same field web's Preferences toggle uses) so the row-density
 *     choice follows the user across web + mobile and the Shows
 *     timeline honours it.
 *   - ACCOUNT section: Sign out (destructive).
 *   - ADMIN section: operator-only, rendered only when `admin.amIAdmin`
 *     returns true. Mirrors the web /admin page — the section + its
 *     confirmation sheet live in components/AdminSection.tsx.
 *   - SHOWBOOK · vX footer (version read from expoConfig).
 *
 * Sign-out: confirmation Alert before clearing the SecureStore session.
 * After signOut(), `useAuth().user` is null, which makes app/index.tsx
 * redirect to /(auth)/signin on the next render. The shared
 * `signOutAndRedirect` helper (lib/auth.ts) also calls
 * router.replace('/(auth)/signin') explicitly so the screen swaps even
 * if the index gate doesn't re-mount immediately.
 */

import React from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Alert,
  StyleSheet,
} from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import {
  Mail,
  Ticket,
  MapPin,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Music,
  RefreshCw,
  Building2,
  MicVocal,
  Library,
} from 'lucide-react-native';
import { useQueryClient } from '@tanstack/react-query';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { SegmentedControl } from '../components/SegmentedControl';
import { AdminSection } from '../components/AdminSection';
import { ConnectedAppsSection } from '../components/ConnectedAppsSection';
import { useTheme, type ThemePreference, type Density } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { signOutAndRedirect, useAuth } from '@/lib/auth';
import { trpc } from '@/lib/trpc';
import { useNetwork, useOfflineSync } from '@/lib/network';
import { useFeedback } from '@/lib/feedback';
import { runOptimisticMutation } from '@/lib/mutations';
import { getCacheOutbox } from '@/lib/cache';
import { useSpotifyConnection } from '@/lib/spotify-connection';
import {
  readLastWarmup,
  warmCacheForOfflineUse,
} from '@/lib/cache/warmup';

interface IntegrationRow {
  id: 'gmail' | 'ticketmaster' | 'google-places' | 'spotify' | 'wikidata';
  label: string;
  icon: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
}

// User integrations: per-account connections the user signs in to. Spotify
// and Gmail use the user's own OAuth, so their status is account-specific
// (Spotify is special-cased in `useIntegrationStatus` via the Phase-0
// `useSpotifyConnection` hook).
const USER_INTEGRATIONS: readonly IntegrationRow[] = [
  { id: 'spotify', label: 'Spotify', icon: Music },
  { id: 'gmail', label: 'Gmail', icon: Mail },
] as const;

// Built-in integrations: enrichment data sources Showbook talks to through
// shared, app-wide keys (or no key, for Wikidata). They aren't tied to the
// user's account and need no sign-in — every account uses the same ones.
const BUILTIN_INTEGRATIONS: readonly IntegrationRow[] = [
  { id: 'ticketmaster', label: 'Ticketmaster', icon: Ticket },
  { id: 'google-places', label: 'Google Places', icon: MapPin },
  { id: 'wikidata', label: 'Wikidata', icon: Library },
] as const;

const APP_VERSION = `v${Constants.expoConfig?.version ?? '0.1.0'}`;

export default function MeScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { user, signOut, token } = useAuth();
  const router = useRouter();
  const network = useNetwork();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast, dismissToast } = useFeedback();
  const { count: pendingCount, openDrawer: openPendingDrawer, syncing } =
    useOfflineSync();
  const [warming, setWarming] = React.useState(false);
  const [lastWarmupAt, setLastWarmupAt] = React.useState<number | null>(() =>
    readLastWarmup(queryClient),
  );

  const runSyncNow = React.useCallback(async () => {
    if (warming || !network.online) return;
    setWarming(true);
    const startedToast = showToast({
      kind: 'info',
      text: 'Syncing offline cache…',
      durationMs: 0,
    });
    try {
      const result = await warmCacheForOfflineUse({
        client: utils.client,
        queryClient,
      });
      setLastWarmupAt(result.finishedAt);
      showToast({
        kind: result.failed === 0 ? 'success' : 'info',
        text:
          result.failed === 0
            ? 'Offline cache ready'
            : `Synced with ${result.failed} failure${result.failed === 1 ? '' : 's'}`,
      });
    } catch (err) {
      showToast({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Sync failed',
      });
    } finally {
      setWarming(false);
      // The "syncing" toast was sticky (durationMs=0); dismiss it explicitly
      // so only the success/error toast remains.
      dismissToast(startedToast);
    }
  }, [warming, network.online, showToast, dismissToast, utils.client, queryClient]);

  // Only call the prefs query once the user has a session; the query is
  // protected and would 401 anonymously. The Me tab only renders behind
  // the auth gate so `token` is normally truthy here.
  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    enabled: Boolean(token),
  });

  const onSignOut = React.useCallback(() => {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () => {
          void signOutAndRedirect(signOut, router);
        },
      },
    ]);
  }, [signOut, router]);

  const initial =
    user?.name?.[0]?.toUpperCase() ??
    user?.email?.[0]?.toUpperCase() ??
    '?';
  const displayName = user?.name ?? user?.email ?? 'Signed in';
  const subtitle = user?.email ? `signed in · ${user.email}` : 'signed in';

  // Take the first region as the effective default. The prefs router models
  // regions as an unordered list (no `isDefault` flag) — picking the first
  // matches the design's single-row "Default region" treatment.
  const defaultRegion = prefsQuery.data?.regions?.[0];

  const back = (
    <Pressable
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
      hitSlop={12}
      accessibilityRole="button"
      accessibilityLabel="Back"
    >
      <ChevronLeft size={24} color={colors.ink} strokeWidth={2} />
    </Pressable>
  );

  return (
    <ScreenWrapper title="Me" eyebrow="ACCOUNT · SETTINGS" leading={back} large>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.userRow}>
          <View style={[styles.avatar, { backgroundColor: colors.accent }]}>
            <Text style={[styles.avatarText, { color: colors.accentText }]}>{initial}</Text>
          </View>
          <View style={styles.userText}>
            <Text style={[styles.userName, { color: colors.ink }]} numberOfLines={1}>
              {displayName}
            </Text>
            <Text style={[styles.userSub, { color: colors.muted }]} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
        </View>

        {/* INTEGRATIONS (per-account) */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>INTEGRATIONS</Text>
        <View
          style={[
            styles.card,
            styles.cardNoPad,
            { backgroundColor: colors.surface, borderColor: colors.rule },
          ]}
        >
          {USER_INTEGRATIONS.map((row, i) => (
            <IntegrationRowView
              key={row.id}
              row={row}
              isLast={i === USER_INTEGRATIONS.length - 1}
              onPress={() => router.push(`/integrations/${row.id}`)}
            />
          ))}
        </View>

        {/* BUILT-IN INTEGRATIONS (app-wide, not account-specific) */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>
          BUILT-IN INTEGRATIONS
        </Text>
        <Text style={[styles.sectionCaption, { color: colors.faint }]}>
          Shared data sources Showbook uses to enrich shows — same for every
          account, no sign-in needed.
        </Text>
        <View
          style={[
            styles.card,
            styles.cardNoPad,
            { backgroundColor: colors.surface, borderColor: colors.rule },
          ]}
        >
          {BUILTIN_INTEGRATIONS.map((row, i) => (
            <IntegrationRowView
              key={row.id}
              row={row}
              isLast={i === BUILTIN_INTEGRATIONS.length - 1}
              onPress={() => router.push(`/integrations/${row.id}`)}
            />
          ))}
        </View>

        {/* CONNECTED APPS — MCP clients approved on the web consent page */}
        <ConnectedAppsSection />

        {/* LIBRARY — venues + artists collections. Mobile has no top-level
            Venues / Artists tabs (web does), so these rows are the entry
            point into the full `/venues` and `/artists` list screens. */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>LIBRARY</Text>
        <View
          style={[
            styles.card,
            styles.cardNoPad,
            { backgroundColor: colors.surface, borderColor: colors.rule },
          ]}
        >
          <Pressable
            onPress={() => router.push('/venues')}
            accessibilityRole="button"
            accessibilityLabel="View all venues"
            testID="me-venues-row"
            style={({ pressed }) => [
              styles.row,
              { borderBottomColor: colors.rule, borderBottomWidth: StyleSheet.hairlineWidth },
              pressed && styles.pressed,
            ]}
          >
            <Building2 size={18} color={colors.muted} strokeWidth={2} />
            <View style={styles.rowText}>
              <Text style={[styles.rowLabel, { color: colors.ink }]}>Venues</Text>
              <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={1}>
                Every stage you have logged or followed
              </Text>
            </View>
            <ChevronRight size={16} color={colors.faint} strokeWidth={2} />
          </Pressable>
          <Pressable
            onPress={() => router.push('/artists')}
            accessibilityRole="button"
            accessibilityLabel="View all artists"
            testID="me-artists-row"
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <MicVocal size={18} color={colors.muted} strokeWidth={2} />
            <View style={styles.rowText}>
              <Text style={[styles.rowLabel, { color: colors.ink }]}>Artists</Text>
              <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={1}>
                Your full lineup of performers
              </Text>
            </View>
            <ChevronRight size={16} color={colors.faint} strokeWidth={2} />
          </Pressable>
        </View>

        {/* REGION */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>REGION</Text>
        <View
          style={[
            styles.card,
            styles.cardNoPad,
            { backgroundColor: colors.surface, borderColor: colors.rule },
          ]}
        >
          <Pressable
            onPress={() => router.push('/regions')}
            accessibilityRole="button"
            accessibilityLabel="Edit regions"
            testID="me-regions-row"
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <MapPin size={18} color={colors.muted} strokeWidth={2} />
            <View style={styles.rowText}>
              <Text style={[styles.rowLabel, { color: colors.ink }]}>Region</Text>
              <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={1}>
                {prefsQuery.isLoading
                  ? 'Loading…'
                  : defaultRegion
                    ? regionRowSubtitle(prefsQuery.data?.regions ?? [], defaultRegion)
                    : 'Tap to add your first region'}
              </Text>
              <Text style={[styles.rowSub, { color: colors.faint, marginTop: 2 }]} numberOfLines={1}>
                powers your daily email
              </Text>
            </View>
            <ChevronRight size={16} color={colors.faint} strokeWidth={2} />
          </Pressable>
        </View>

        {/* SYNC */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>SYNC</Text>
        <View
          style={[
            styles.card,
            styles.cardNoPad,
            { backgroundColor: colors.surface, borderColor: colors.rule },
          ]}
        >
          <Pressable
            onPress={openPendingDrawer}
            accessibilityRole="button"
            accessibilityLabel="Open pending changes"
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <CloudUpload size={18} color={colors.muted} strokeWidth={2} />
            <View style={styles.rowText}>
              <Text style={[styles.rowLabel, { color: colors.ink }]}>
                {pendingCount === 0
                  ? 'No changes pending'
                  : `${pendingCount} change${pendingCount === 1 ? '' : 's'} pending`}
              </Text>
              <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={1}>
                {syncing
                  ? 'Syncing now…'
                  : pendingCount === 0
                    ? 'All caught up'
                    : 'Tap to review or retry'}
              </Text>
            </View>
            <ChevronRight size={16} color={colors.faint} strokeWidth={2} />
          </Pressable>
          <Pressable
            onPress={() => {
              void runSyncNow();
            }}
            disabled={warming || !network.online}
            accessibilityRole="button"
            accessibilityLabel="Sync offline cache"
            testID="me-sync-now"
            style={({ pressed }) => [
              styles.row,
              {
                borderTopColor: colors.rule,
                borderTopWidth: StyleSheet.hairlineWidth,
                opacity: warming || !network.online ? 0.5 : 1,
              },
              pressed && styles.pressed,
            ]}
          >
            <RefreshCw size={18} color={colors.muted} strokeWidth={2} />
            <View style={styles.rowText}>
              <Text style={[styles.rowLabel, { color: colors.ink }]}>
                {warming ? 'Syncing now…' : 'Sync offline cache'}
              </Text>
              <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={1}>
                {!network.online
                  ? 'Connect to a network to sync'
                  : lastWarmupAt
                    ? `Last synced ${formatRelative(new Date(lastWarmupAt))}`
                    : 'Never synced'}
              </Text>
            </View>
          </Pressable>
        </View>

        {/* APPEARANCE */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>APPEARANCE</Text>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.rule },
          ]}
        >
          <Text style={[styles.cardEyebrow, { color: colors.muted }]}>THEME</Text>
          <ThemePreferenceSelector />
          <View style={styles.cardSpacer} />
          <Text style={[styles.cardEyebrow, { color: colors.muted }]}>DENSITY</Text>
          <DensitySelector />
        </View>

        {/* ACCOUNT */}
        <Text style={[styles.sectionLabel, { color: colors.muted }]}>ACCOUNT</Text>
        <View
          style={[
            styles.card,
            styles.cardNoPad,
            { backgroundColor: colors.surface, borderColor: colors.rule },
          ]}
        >
          <Pressable
            onPress={onSignOut}
            style={({ pressed }) => [styles.signOutRow, pressed && styles.pressed]}
          >
            <Text style={[styles.signOutLabel, { color: colors.danger }]}>Sign out</Text>
          </Pressable>
        </View>

        {/* ADMIN — operator-only; AdminSection self-gates on admin.amIAdmin
            and renders nothing for non-admins. */}
        <AdminSection />

        <Text style={[styles.footer, { color: colors.faint }]}>
          SHOWBOOK · {APP_VERSION}
        </Text>
      </ScrollView>
    </ScreenWrapper>
  );
}

function IntegrationRowView({
  row,
  isLast,
  onPress,
}: {
  row: IntegrationRow;
  isLast: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const Icon = row.icon;
  const status = useIntegrationStatus(row.id);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Manage ${row.label} integration`}
      testID={`integration-row-${row.id}`}
      style={({ pressed }) => [
        styles.row,
        !isLast && { borderBottomColor: colors.rule, borderBottomWidth: StyleSheet.hairlineWidth },
        pressed && styles.pressed,
      ]}
    >
      <Icon size={18} color={colors.muted} strokeWidth={2} />
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: colors.ink }]}>{row.label}</Text>
        <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={1}>
          {status}
        </Text>
      </View>
      <ChevronRight size={16} color={colors.faint} strokeWidth={2} />
    </Pressable>
  );
}

/**
 * Per-row status text.
 *  - Spotify is a per-user OAuth integration with live connection state.
 *  - Ticketmaster + Google Places are app-wide API keys baked into the
 *    Showbook backend (`TICKETMASTER_API_KEY` / `GOOGLE_PLACES_API_KEY`),
 *    so they're effectively always-on for every signed-in user. The
 *    `[id].tsx` detail screen explains this when tapped.
 *  - Gmail isn't a persistent connection — it's a one-time inbox scan
 *    (`integrations/gmail.tsx`) that pulls past tickets into the logbook,
 *    so "Not connected" misreads as a broken integration. Label it for
 *    what it is.
 */
function useIntegrationStatus(id: IntegrationRow['id']): string {
  // The hook always renders — we read it unconditionally and ignore the
  // value for non-Spotify rows. Cheap (cached connectionStatus query).
  const spotify = useSpotifyConnection();
  if (id === 'ticketmaster' || id === 'google-places' || id === 'wikidata')
    return 'Connected · Built-in';
  if (id === 'gmail') return 'One-time import';
  if (id !== 'spotify') return 'Not connected';
  if (spotify.connection.status === 'loading') return 'Checking…';
  if (spotify.connection.status === 'disconnected') return 'Not connected';
  return spotify.connection.displayName
    ? `Connected · ${spotify.connection.displayName}`
    : 'Connected';
}

/**
 * Subtitle for the Region row. With one region we show the dot-separated
 * "City · Radius" pattern from the web Preferences page; with multiple
 * we show the default-region detail plus a "+N more" hint so the user
 * knows the row is plural.
 */
function regionRowSubtitle(
  regions: readonly { cityName: string; radiusMiles: number }[],
  primary: { cityName: string; radiusMiles: number },
): string {
  const head = `${primary.cityName} · ${primary.radiusMiles}mi`;
  if (regions.length <= 1) return head;
  return `${head} · +${regions.length - 1} more`;
}

function ThemePreferenceSelector(): React.JSX.Element {
  const { preference, setPreference } = useTheme();
  return (
    <SegmentedControl<ThemePreference>
      options={[
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' },
        { value: 'system', label: 'System' },
      ]}
      value={preference}
      onChange={setPreference}
    />
  );
}

function formatRelative(d: Date): string {
  const diffMs = Date.now() - d.getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'just now';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * Density control — writes the server-synced `preferences.compactMode`
 * (web's Preferences toggle writes the same field) so the choice follows
 * the user across surfaces and the Shows timeline renders compact vs
 * comfortable rows accordingly. Routed through `runOptimisticMutation`
 * so the flip survives offline / kill via the `pending_writes` outbox —
 * the OfflineBridge dispatcher already handles `preferences.update`.
 */
function DensitySelector(): React.JSX.Element {
  const { token } = useAuth();
  const utils = trpc.useUtils();
  const { showToast } = useFeedback();
  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    enabled: Boolean(token),
  });
  const compactMode = prefsQuery.data?.preferences?.compactMode ?? false;
  const density: Density = compactMode ? 'compact' : 'comfortable';
  const [pending, setPending] = React.useState(false);

  const onChange = React.useCallback(
    async (value: Density) => {
      const nextCompact = value === 'compact';
      if (pending || nextCompact === compactMode) return;
      setPending(true);
      try {
        await runOptimisticMutation({
          mutation: 'preferences.update',
          input: { compactMode: nextCompact },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.preferences.update.mutate(input),
          optimistic: {
            snapshot: () => utils.preferences.get.getData(),
            apply: (input) => {
              utils.preferences.get.setData(undefined, (prev) =>
                prev
                  ? {
                      ...prev,
                      preferences: {
                        ...prev.preferences,
                        compactMode: input.compactMode ?? false,
                      },
                    }
                  : prev,
              );
            },
            rollback: (snapshot) => {
              utils.preferences.get.setData(undefined, snapshot);
            },
          },
          reconcile: (result) => {
            // Apply the canonical server row directly instead of firing a
            // fresh `invalidate()` refetch — the mutation already returns the
            // updated preferences, so a refetch is a redundant round trip
            // that can itself race / fail on a flaky connection.
            utils.preferences.get.setData(undefined, (prev) =>
              prev ? { ...prev, preferences: result } : prev,
            );
          },
        });
      } catch (err) {
        // The write is durably enqueued in the outbox before the network
        // call, so a transient/transport failure — flaky cell, a non-JSON
        // edge response that surfaces as a raw "JSON Parse error: Unexpected
        // character: <", a 5xx — is not a dead end: OfflineBridge replays it
        // on reconnect. Rolling the toggle back and dumping that cryptic
        // parse error on the user (which the old catch did) fights the
        // offline-first design. Keep the optimistic state and stay quiet for
        // those; only a genuine client rejection (4xx) is worth surfacing.
        const status =
          (err as { data?: { httpStatus?: number } } | null | undefined)?.data
            ?.httpStatus ?? 0;
        const isTransient = status === 0 || status >= 500;
        if (isTransient) {
          // runOptimisticMutation rolled the cache back before throwing;
          // re-apply so the UI reflects the change that's now queued.
          utils.preferences.get.setData(undefined, (prev) =>
            prev
              ? {
                  ...prev,
                  preferences: { ...prev.preferences, compactMode: nextCompact },
                }
              : prev,
          );
        } else {
          showToast({
            kind: 'error',
            text: 'Could not update density. Please try again.',
          });
        }
      } finally {
        setPending(false);
      }
    },
    [pending, compactMode, showToast, utils],
  );

  return (
    <SegmentedControl<Density>
      options={[
        { value: 'comfortable', label: 'Comfortable' },
        { value: 'compact', label: 'Compact' },
      ]}
      value={density}
      onChange={(value) => void onChange(value)}
    />
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingBottom: 48,
  },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 4,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: RADII.pill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    fontFamily: 'Geist Sans 700',
    fontSize: 22,
  },
  userText: {
    flex: 1,
    minWidth: 0,
  },
  userName: {
    fontFamily: 'Geist Sans 700',
    fontSize: 17,
  },
  userSub: {
    fontFamily: 'Geist Sans 400',
    fontSize: 12,
    marginTop: 2,
  },
  sectionLabel: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 1.05,
    textTransform: 'uppercase',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 8,
  },
  sectionCaption: {
    fontFamily: 'Geist Sans 400',
    fontSize: 12,
    lineHeight: 16,
    paddingHorizontal: 20,
    paddingBottom: 10,
    marginTop: -4,
  },
  card: {
    marginHorizontal: 16,
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 16,
  },
  cardNoPad: {
    padding: 0,
    overflow: 'hidden',
  },
  cardEyebrow: {
    fontFamily: 'Geist Sans 600',
    fontSize: 11,
    letterSpacing: 0.88,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  cardSpacer: {
    height: 16,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowLabel: {
    fontFamily: 'Geist Sans 500',
    fontSize: 14,
  },
  rowSub: {
    fontFamily: 'Geist Sans 400',
    fontSize: 11,
    marginTop: 2,
  },
  signOutRow: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  signOutLabel: {
    fontFamily: 'Geist Sans 500',
    fontSize: 14,
  },
  pressed: {
    opacity: 0.85,
  },
  footer: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 1.05,
    textAlign: 'center',
    paddingTop: 24,
  },
});
