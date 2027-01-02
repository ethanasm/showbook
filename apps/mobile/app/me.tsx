/**
 * Me: one short page of settings. A yellow profile card, then four groups of
 * rows built from `components/settings/SettingsList`. Anything with more to
 * it than a switch opens its own screen.
 *
 *   - Connections: the music services (each a switch, and a row that opens
 *     its screen), ticket emails, AI assistants.
 *   - Preferences: daily email, AI help, theme, compact lists, setlist spoilers.
 *     Theme stays on this phone; the rest are saved to the account, as on
 *     web Settings.
 *   - Your stuff: Following, Artists, Venues, and the offline copy.
 *   - Account: Admin (operators only), the data download, help, sign out, delete.
 *
 * Column: full width on phone, 640 and centred on medium and tablet.
 * Sign-out asks first, then `signOutAndRedirect` swaps to sign-in.
 */

import React from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useQueryClient } from '@tanstack/react-query';
import { AI_SETTING, ALERT_WORDS, canSubscribe, isDemoUserId, planSummary, subscriptionSummary } from '@showbook/shared';
import {
  Bell,
  CalendarDays,
  Download,
  EyeOff,
  Heart,
  HelpCircle,
  List,
  LogOut,
  Mail,
  MapPin,
  Music,
  RefreshCw,
  Shield,
  Sparkles,
  Star,
  Sun,
  Ticket,
  Trash2,
  UserRound,
  WandSparkles,
} from '@/lib/icons';
import { AiConsentSheet, useAiConsent } from '../components/AiConsent';
import { DeleteDataSheet } from '../components/DeleteDataSheet';
import { SegmentedControl } from '../components/SegmentedControl';
import {
  SettingsRow,
  SettingsScreen,
  SettingsSection,
  SettingsSwitch,
} from '../components/settings/SettingsList';
import { useAccountActions } from '../components/settings/useAccountActions';
import { useMusicServices } from '../components/settings/useMusicServices';
import { usePreferences } from '../components/settings/usePreferences';
import { MUSIC_SERVICE_NAME, MUSIC_SERVICE_ROUTE, type MusicService } from '@/lib/account-access';
import { signOutAndRedirect, useAuth } from '@/lib/auth';
import { readLastWarmup, warmCacheForOfflineUse } from '@/lib/cache/warmup';
import { refreshFailureMessage } from '@/lib/refresh-failure';
import { ticketEmailsRow } from '@/lib/email-forwarding';
import { API_URL } from '@/lib/env';
import { useFeedback } from '@/lib/feedback';
import {
  SPOILER_OPTIONS,
  assistantsDetail,
  musicServiceDetail,
  offlineCopyDetail,
  profileInitials,
  profileSubtitle,
  type ConnectionState,
  type SetlistSpoilers,
} from '@/lib/me-settings';
import { useNetwork, useOfflineSync } from '@/lib/network';
import { useSpotifyConnection } from '@/lib/spotify-connection';
import { useTheme, type ThemePreference } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useSubscription } from '@/lib/useSubscription';

const APP_VERSION = `v${Constants.expoConfig?.version ?? '0.1.0'}`;

export default function MeScreen(): React.JSX.Element {
  const { tokens, preference, setPreference } = useTheme();
  const { colors } = tokens;
  const { user, signOut, token } = useAuth();
  const router = useRouter();
  const network = useNetwork();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast, dismissToast } = useFeedback();
  const music = useMusicServices();
  const preferences = usePreferences();
  const ai = useAiConsent();
  const spotify = useSpotifyConnection();
  const appleMusicQuery = trpc.appleMusic.connectionStatus.useQuery(undefined, {
    enabled: Boolean(token),
  });
  const { count: pendingCount, openDrawer: openPendingDrawer, syncing } = useOfflineSync();
  const [warming, setWarming] = React.useState(false);
  const [lastWarmupAt, setLastWarmupAt] = React.useState<number | null>(() =>
    readLastWarmup(queryClient),
  );

  const adminQuery = trpc.admin.amIAdmin.useQuery(undefined, { enabled: Boolean(token) });
  const live = { enabled: Boolean(token) && network.online, staleTime: 60_000 };
  const forwardingQuery = trpc.emailForwarding.status.useQuery(undefined, live);
  const forwardedPendingQuery = trpc.emailForwarding.pendingCount.useQuery(undefined, live);
  // Null while the subscription is off, which hides the row.
  const { status: subscription, plan } = useSubscription(live);
  // Null while the alert screens are off; the daily email keeps its own row then.
  const alertsOn = Boolean(trpc.alerts.get.useQuery(undefined, live).data);
  const withoutPro = plan !== null && plan.tier !== 'pro';
  // Null while it is switched off, which hides the row.
  const calendarQuery = trpc.schedule.calendar.useQuery({}, live);
  const assistantsQuery = trpc.mcpConnections.list.useQuery(undefined, live);
  const ticketEmails = ticketEmailsRow(
    network.online,
    forwardingQuery.data,
    (forwardedPendingQuery.data?.count ?? 0) + (forwardedPendingQuery.data?.unread ?? 0),
  );

  const runSyncNow = React.useCallback(async () => {
    if (warming || !network.online) return;
    setWarming(true);
    const startedToast = showToast({
      kind: 'info',
      text: 'Updating your offline copy…',
      durationMs: 0,
    });
    try {
      const result = await warmCacheForOfflineUse({ client: utils.client, queryClient });
      if (result.stopped === 'signed-out' || result.stopped === 'subscription-required') return;
      if (result.stopped === 'session-expired') {
        showToast({
          kind: 'error',
          text: refreshFailureMessage('session-expired'),
          action: { label: 'Sign in', onPress: () => void signOutAndRedirect(signOut, router) },
        });
        return;
      }
      setLastWarmupAt(result.finishedAt);
      showToast({
        kind: result.failed === 0 ? 'success' : 'info',
        text:
          result.failed === 0
            ? 'Offline copy is up to date'
            : `Updated with ${result.failed} failure${result.failed === 1 ? '' : 's'}`,
      });
    } catch (err) {
      showToast({ kind: 'error', text: err instanceof Error ? err.message : 'Sync failed' });
    } finally {
      setWarming(false);
      // The "syncing" toast is sticky; dismiss it so only the result stays.
      dismissToast(startedToast);
    }
  }, [
    warming,
    network.online,
    showToast,
    dismissToast,
    utils.client,
    queryClient,
    signOut,
    router,
  ]);

  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const account = useAccountActions();

  const connections: Record<MusicService, ConnectionState> = {
    spotify: spotify.connection.status,
    appleMusic: !appleMusicQuery.data
      ? 'loading'
      : appleMusicQuery.data.connected
        ? 'connected'
        : 'disconnected',
  };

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

      <SettingsSection title="Connections">
        {music.services.map(({ service, on }) => (
          <SettingsRow
            key={service}
            icon={Music}
            label={MUSIC_SERVICE_NAME[service]}
            detail={musicServiceDetail(on, connections[service])}
            accessory={on ? 'chevron' : undefined}
            onPress={on ? () => router.push(MUSIC_SERVICE_ROUTE[service]) : undefined}
            testID={`me-${service}-row`}
            control={
              <SettingsSwitch
                on={on}
                onChange={(next) => void music.setOn(service, next)}
                disabled={music.disabled}
                label={`Use ${MUSIC_SERVICE_NAME[service]}`}
                testID={`music-switch-${service}`}
              />
            }
          />
        ))}
        <SettingsRow
          icon={Ticket}
          label="Ticket emails"
          detail={ticketEmails.detail}
          accessory="chevron"
          onPress={() => router.push(ticketEmails.route)}
          testID="me-ticket-emails-row"
        />
        {calendarQuery.data ? (
          <SettingsRow
            icon={CalendarDays}
            label="Private calendar"
            detail={calendarQuery.data.url ? 'On' : 'Off'}
            accessory="chevron"
            onPress={() => router.push('/integrations/calendar')}
            testID="me-calendar-row"
          />
        ) : null}
        <SettingsRow
          icon={Sparkles}
          label="AI assistants"
          detail={assistantsDetail(network.online, assistantsQuery.data)}
          accessory="chevron"
          onPress={() => router.push('/integrations/assistants')}
          testID="me-assistants-row"
        />
      </SettingsSection>

      <SettingsSection title="Preferences">
        {alertsOn ? (
          <SettingsRow
            icon={Bell}
            label={ALERT_WORDS.title}
            detail={ALERT_WORDS.rowDetail}
            accessory="chevron"
            onPress={() => router.push('/alerts')}
            testID="me-alerts-row"
          />
        ) : (
          <SettingsRow
            icon={Mail}
            label="Daily email"
            detail="Sent every morning"
            accessory={
              <SettingsSwitch
                on={preferences.values.emailNotifications}
                onChange={(next) => void preferences.update({ emailNotifications: next })}
                disabled={!preferences.ready}
                label="Daily email"
                testID="me-daily-email"
              />
            }
          />
        )}
        <SettingsRow
          icon={WandSparkles}
          label={AI_SETTING.label}
          detail={AI_SETTING.detail}
          accessory={
            // Saved on the spot, never queued: "off" has to mean off now.
            <SettingsSwitch
              on={ai.accepted}
              onChange={(next) => {
                if (next) void ai.ask();
                else ai.turnOff();
              }}
              disabled={!ai.ready || !network.online || ai.turningOff}
              label={AI_SETTING.label}
              testID="me-ai-help"
            />
          }
        />
        <SettingsRow
          icon={Sun}
          label="Theme"
          wrap
          accessory={
            <SegmentedControl<ThemePreference>
              testID="me-theme"
              segments="content"
              options={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
                { value: 'system', label: 'System' },
              ]}
              value={preference}
              onChange={setPreference}
            />
          }
        />
        <SettingsRow
          icon={List}
          label="Compact lists"
          accessory={
            <SettingsSwitch
              on={preferences.values.compactMode}
              onChange={(next) => void preferences.update({ compactMode: next })}
              disabled={!preferences.ready}
              label="Compact lists"
              testID="me-compact"
            />
          }
        />
        <SettingsRow
          icon={EyeOff}
          label="Setlist spoilers"
          // The app itself shows predicted songs without a reveal step.
          detail="Web and email"
          wrap
          accessory={
            <SegmentedControl<SetlistSpoilers>
              testID="me-spoilers"
              segments="content"
              options={SPOILER_OPTIONS}
              value={preferences.values.setlistSpoilers}
              onChange={(next) => {
                if (preferences.ready) void preferences.update({ setlistSpoilers: next });
              }}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title="Your stuff">
        {subscription ? (
          <SettingsRow
            icon={Star}
            label={withoutPro ? 'Showbook Pro' : 'Manage subscription'}
            detail={withoutPro && canSubscribe(subscription) ? planSummary(plan) : subscriptionSummary(subscription)}
            accessory="chevron"
            onPress={() => router.push('/subscribe')}
            testID="me-subscription-row"
          />
        ) : null}
        <SettingsRow
          icon={Heart}
          label="Following"
          detail="Artists, venues and regions"
          accessory="chevron"
          onPress={() => router.push('/following')}
          testID="me-following-row"
        />
        <SettingsRow
          icon={UserRound}
          label="Artists"
          accessory="chevron"
          onPress={() => router.push('/artists')}
          testID="me-artists-row"
        />
        <SettingsRow
          icon={MapPin}
          label="Venues"
          accessory="chevron"
          onPress={() => router.push('/venues')}
          testID="me-venues-row"
        />
        <SettingsRow
          icon={RefreshCw}
          label="Offline copy"
          detail={offlineCopyDetail({
            online: network.online,
            pending: pendingCount,
            syncing: warming || syncing,
            lastWarmupAt,
          })}
          accessory={pendingCount > 0 ? 'chevron' : undefined}
          onPress={pendingCount > 0 ? openPendingDrawer : () => void runSyncNow()}
          disabled={pendingCount === 0 && (warming || !network.online)}
          accessibilityHint={pendingCount > 0 ? 'Shows what is waiting' : 'Updates it now'}
          testID="me-offline-row"
        />
      </SettingsSection>

      <SettingsSection title="Account">
        {adminQuery.data?.isAdmin ? (
          <SettingsRow
            icon={Shield}
            label="Admin"
            accessory="chevron"
            onPress={() => router.push('/admin')}
            testID="me-admin-row"
          />
        ) : null}
        <SettingsRow
          icon={Download}
          label={account.exporting ? 'Preparing your data…' : 'Download your data'}
          onPress={account.onExport}
          disabled={account.exporting || !network.online}
          testID="me-export"
        />
        <SettingsRow
          icon={HelpCircle}
          label="Help and support"
          accessory="chevron"
          onPress={() => {
            if (!API_URL) return;
            Linking.openURL(`${API_URL}/support`).catch(() => {
              showToast({ kind: 'error', text: "Couldn't open the support page" });
            });
          }}
          testID="me-support"
        />
        <SettingsRow icon={LogOut} label="Sign out" onPress={account.onSignOut} testID="me-sign-out" />
        {isDemoUserId(user?.id) ? null : (
          <SettingsRow
            icon={Trash2}
            label="Delete shows or account"
            destructive
            onPress={() => setDeleteOpen(true)}
            testID="me-delete"
          />
        )}
      </SettingsSection>
      <AiConsentSheet open={ai.open} panel={ai.panel} />
      <DeleteDataSheet
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        email={user?.email ?? null}
        onAccountDeleted={account.onAccountDeleted}
      />

      <Text style={[styles.footer, { color: colors.muted }]}>Showbook {APP_VERSION}</Text>
    </SettingsScreen>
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
