/**
 * Me — account, appearance, integrations, connected apps, library,
 * regions, sync and sign-out. Datebook layout (plan Task 4.7, mockup
 * `C-Mobile-Me`): a yellow profile card, then sentence-case sections of
 * filled rows built from `components/settings/SettingsList`.
 *
 *   - Appearance: Theme (Light / Dark / System, device-local) and Density
 *     (Comfortable / Compact). Density writes the server-synced
 *     `preferences.compactMode` (the field web's Preferences toggle uses)
 *     through the offline outbox.
 *   - Music services: a switch for each one the account can have.
 *   - Integrations: Spotify, Apple Music and Gmail, per account. Built-in
 *     integrations: Ticketmaster, Google Places and Wikidata, app-wide.
 *     Every row pushes `/integrations/[id]`.
 *   - Connected apps: MCP clients approved on the web consent page.
 *   - Library: Venues and Artists (mobile has no top-level tabs for them).
 *   - Region: pushes `/regions`.
 *   - Sync: the pending-writes drawer and the offline cache warm-up.
 *   - Account: Admin (operator-only, pushes `/admin`, the mirror of web
 *     /admin) and Sign out.
 *
 * Column: full width on phone, 640 and centred on medium and tablet.
 * Sign-out asks first, then `signOutAndRedirect` swaps to sign-in.
 */

import React from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import {
  Clock,
  Crosshair,
  Globe,
  List,
  LogOut,
  Inbox,
  Mail,
  MapPin,
  Music,
  RefreshCw,
  Shield,
  Sun,
  Ticket,
  Trash2,
  UserRound,
} from '@/lib/icons';
import { useQueryClient } from '@tanstack/react-query';
import { SegmentedControl } from '../components/SegmentedControl';
import { ConnectedAppsSection } from '../components/ConnectedAppsSection';
import { MusicServicesSection } from '../components/MusicServicesSection';
import { DeleteAccountSheet } from '../components/DeleteAccountSheet';
import {
  SettingsRow,
  SettingsScreen,
  SettingsSection,
  SettingsTag,
  type SettingsIcon,
} from '../components/settings/SettingsList';
import { useTheme, type ThemePreference, type Density } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { signOutAndRedirect, useAuth } from '@/lib/auth';
import { isDemoUserId } from '@showbook/shared';
import { trpc } from '@/lib/trpc';
import { useNetwork, useOfflineSync } from '@/lib/network';
import { useFeedback } from '@/lib/feedback';
import { runOptimisticMutation } from '@/lib/mutations';
import { getCacheOutbox } from '@/lib/cache';
import { useSpotifyConnection } from '@/lib/spotify-connection';
import { withAccess, type AccessFeature } from '@/lib/account-access';
import { useAccountAccess } from '@/lib/useAccountAccess';
import { readLastWarmup, warmCacheForOfflineUse } from '@/lib/cache/warmup';
import { forwardingRowStatus } from '@/lib/email-forwarding';
import {
  integrationStatus,
  pendingDetail,
  pendingLabel,
  profileInitials,
  profileSubtitle,
  regionSummary,
  syncDetail,
  type IntegrationId,
} from '@/lib/me-settings';

interface IntegrationRow {
  id: IntegrationId;
  label: string;
  icon: SettingsIcon;
  /** The switch the row needs (`account.access`); left out without it. */
  feature?: AccessFeature;
}

// Per-account connections the user signs in to.
const USER_INTEGRATIONS: readonly IntegrationRow[] = [
  { id: 'spotify', label: 'Spotify', icon: Music, feature: 'spotify' },
  { id: 'apple-music', label: 'Apple Music', icon: Music, feature: 'appleMusic' },
  { id: 'gmail', label: 'Gmail', icon: Mail },
];

// Enrichment sources Showbook reaches through shared, app-wide keys.
const BUILTIN_INTEGRATIONS: readonly IntegrationRow[] = [
  { id: 'ticketmaster', label: 'Ticketmaster', icon: Ticket },
  { id: 'google-places', label: 'Google Places', icon: MapPin },
  { id: 'wikidata', label: 'Wikidata', icon: Globe },
];

const APP_VERSION = `v${Constants.expoConfig?.version ?? '0.1.0'}`;

// Segment widths: inline beside the label from about 360pt of card width,
// wrapped under it below that (SettingsRow `wrap`).
const THEME_SEGMENT_WIDTH = 196;
const DENSITY_SEGMENT_WIDTH = 212;

export default function MeScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { user, signOut, token } = useAuth();
  const router = useRouter();
  const network = useNetwork();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast, dismissToast } = useFeedback();
  const spotify = useSpotifyConnection();
  const access = useAccountAccess();
  const appleMusicQuery = trpc.appleMusic.connectionStatus.useQuery(undefined, {
    enabled: Boolean(token),
  });
  const { count: pendingCount, openDrawer: openPendingDrawer, syncing } = useOfflineSync();
  const [warming, setWarming] = React.useState(false);
  const [lastWarmupAt, setLastWarmupAt] = React.useState<number | null>(() =>
    readLastWarmup(queryClient),
  );

  const prefsQuery = trpc.preferences.get.useQuery(undefined, { enabled: Boolean(token) });
  const adminQuery = trpc.admin.amIAdmin.useQuery(undefined, { enabled: Boolean(token) });
  const forwardingQuery = trpc.emailForwarding.status.useQuery(undefined, {
    enabled: Boolean(token) && network.online,
    staleTime: 60_000,
  });
  const forwardedPendingQuery = trpc.emailForwarding.pendingCount.useQuery(undefined, {
    enabled: Boolean(token) && network.online,
    staleTime: 60_000,
  });
  // Null hides the row: the server has no inbound mail domain.
  const emailForwardingStatus = network.online
    ? forwardingRowStatus(forwardingQuery.data, forwardedPendingQuery.data?.count ?? 0)
    : 'Available when online';

  const runSyncNow = React.useCallback(async () => {
    if (warming || !network.online) return;
    setWarming(true);
    const startedToast = showToast({ kind: 'info', text: 'Syncing offline cache…', durationMs: 0 });
    try {
      const result = await warmCacheForOfflineUse({ client: utils.client, queryClient });
      setLastWarmupAt(result.finishedAt);
      showToast({
        kind: result.failed === 0 ? 'success' : 'info',
        text:
          result.failed === 0
            ? 'Offline cache ready'
            : `Synced with ${result.failed} failure${result.failed === 1 ? '' : 's'}`,
      });
    } catch (err) {
      showToast({ kind: 'error', text: err instanceof Error ? err.message : 'Sync failed' });
    } finally {
      setWarming(false);
      // The "syncing" toast is sticky; dismiss it so only the result stays.
      dismissToast(startedToast);
    }
  }, [warming, network.online, showToast, dismissToast, utils.client, queryClient]);

  const [deleteOpen, setDeleteOpen] = React.useState(false);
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

  const spotifyStatus =
    spotify.connection.status === 'connected'
      ? { status: 'connected' as const, displayName: spotify.connection.displayName }
      : spotify.connection;
  const appleMusicStatus = !appleMusicQuery.data
    ? { status: 'loading' as const }
    : appleMusicQuery.data.connected
      ? { status: 'connected' as const, displayName: null }
      : { status: 'disconnected' as const };

  // The music rows stay out until the access query answers (or its cached
  // answer is read offline).
  const userIntegrations = withAccess(USER_INTEGRATIONS, access, (row) => row.feature ?? null);

  const regions = prefsQuery.data?.regions ?? [];
  const regionText = prefsQuery.isLoading ? 'Loading…' : regionSummary(regions);

  return (
    <SettingsScreen
      title="Me"
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
    >
      <View
        style={[styles.profile, { backgroundColor: colors.accent }]}
        testID="me-profile"
        accessible
        accessibilityLabel={`${user?.name ?? user?.email ?? 'Signed in'}, ${profileSubtitle(user?.email)}`}
      >
        <View style={[styles.avatar, { backgroundColor: colors.accentText }]}>
          <Text style={[styles.avatarText, { color: colors.accent }]}>{profileInitials(user)}</Text>
        </View>
        <View style={styles.profileText}>
          <Text style={[styles.profileName, { color: colors.accentText }]} numberOfLines={1}>
            {user?.name ?? user?.email ?? 'Signed in'}
          </Text>
          <Text style={[styles.profileSub, { color: colors.accentText }]} numberOfLines={1}>
            {profileSubtitle(user?.email)}
          </Text>
        </View>
      </View>

      <SettingsSection title="Appearance">
        <SettingsRow
          icon={Sun}
          label="Theme"
          wrap
          accessory={
            <View style={{ width: THEME_SEGMENT_WIDTH }}>
              <ThemePreferenceSelector />
            </View>
          }
        />
        <SettingsRow
          icon={List}
          label="Density"
          wrap
          accessory={
            <View style={{ width: DENSITY_SEGMENT_WIDTH }}>
              <DensitySelector />
            </View>
          }
        />
      </SettingsSection>

      <MusicServicesSection />

      <SettingsSection title="Integrations">
        {userIntegrations.map((row) => (
          <SettingsRow
            key={row.id}
            icon={row.icon}
            label={row.label}
            value={integrationStatus(
              row.id,
              row.id === 'apple-music' ? appleMusicStatus : spotifyStatus,
            )}
            accessory="chevron"
            onPress={() => router.push(`/integrations/${row.id}`)}
            accessibilityHint={`Manage ${row.label} integration`}
            testID={`integration-row-${row.id}`}
          />
        ))}
        {emailForwardingStatus !== null ? (
          <SettingsRow
            icon={Inbox}
            label="Email forwarding"
            value={emailForwardingStatus}
            accessory="chevron"
            onPress={() => router.push('/integrations/email')}
            accessibilityHint="Manage email forwarding"
            testID="integration-row-email"
          />
        ) : null}
      </SettingsSection>

      <SettingsSection
        title="Built-in integrations"
        caption="Shared data sources Showbook uses to enrich shows. Same for every account, no sign-in needed."
      >
        {BUILTIN_INTEGRATIONS.map((row) => (
          <SettingsRow
            key={row.id}
            icon={row.icon}
            label={row.label}
            accessory={<SettingsTag label="Connected" />}
            onPress={() => router.push(`/integrations/${row.id}`)}
            // The Connected tag is a node, not the row's value, so name it here.
            accessibilityLabel={`${row.label}, Connected`}
            accessibilityHint={`Manage ${row.label} integration`}
            testID={`integration-row-${row.id}`}
          />
        ))}
      </SettingsSection>

      <ConnectedAppsSection />

      <SettingsSection title="Library">
        <SettingsRow
          icon={MapPin}
          label="Venues"
          detail="Every stage you have logged or followed"
          accessory="chevron"
          onPress={() => router.push('/venues')}
          accessibilityHint="View all venues"
          testID="me-venues-row"
        />
        <SettingsRow
          icon={UserRound}
          label="Artists"
          detail="Your full lineup of performers"
          accessory="chevron"
          onPress={() => router.push('/artists')}
          accessibilityHint="View all artists"
          testID="me-artists-row"
        />
      </SettingsSection>

      <SettingsSection title="Region">
        <SettingsRow
          icon={Crosshair}
          label="Regions"
          detail={`${regionText}\nPowers Discover and your daily email`}
          accessory="chevron"
          onPress={() => router.push('/regions')}
          accessibilityHint="Edit regions"
          testID="me-regions-row"
        />
      </SettingsSection>

      <SettingsSection title="Sync">
        <SettingsRow
          icon={Clock}
          label={pendingLabel(pendingCount)}
          detail={pendingDetail(pendingCount, syncing)}
          accessory="chevron"
          onPress={openPendingDrawer}
          accessibilityHint="Open pending changes"
          testID="me-pending-row"
        />
        <SettingsRow
          icon={RefreshCw}
          label={warming ? 'Syncing now…' : 'Sync offline cache'}
          detail={syncDetail(network.online, lastWarmupAt)}
          onPress={() => {
            void runSyncNow();
          }}
          disabled={warming || !network.online}
          testID="me-sync-now"
        />
      </SettingsSection>

      <SettingsSection title="Account">
        {adminQuery.data?.isAdmin ? (
          <SettingsRow
            icon={Shield}
            label="Admin"
            detail="Operator jobs and backfills"
            accessory="chevron"
            onPress={() => router.push('/admin')}
            testID="me-admin-row"
          />
        ) : null}
        <SettingsRow
          icon={LogOut}
          label="Sign out"
          destructive
          onPress={onSignOut}
          testID="me-sign-out"
        />
        {isDemoUserId(user?.id) ? null : (
          <SettingsRow
            icon={Trash2}
            label="Delete account"
            detail="Erases everything, right away"
            destructive
            onPress={() => setDeleteOpen(true)}
            testID="me-delete-account"
          />
        )}
      </SettingsSection>
      <DeleteAccountSheet
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        email={user?.email ?? null}
        onDeleted={() => void signOutAndRedirect(signOut, router)}
      />

      <Text style={[styles.footer, { color: colors.muted }]}>Showbook {APP_VERSION}</Text>
    </SettingsScreen>
  );
}

function ThemePreferenceSelector(): React.JSX.Element {
  const { preference, setPreference } = useTheme();
  return (
    <SegmentedControl<ThemePreference>
      testID="me-theme"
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
      testID="me-density"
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
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: RADII.lg,
    padding: 16,
    marginTop: 8,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  profileText: { flex: 1, minWidth: 0 },
  profileName: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  profileSub: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  footer: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    textAlign: 'center',
    paddingTop: 20,
  },
});
