/**
 * Spotify integration manage screen. Datebook layout (plan Task 4.7,
 * mockup `C-Mobile-Spotify`). Mirrors the web Preferences → Integrations
 * row: "Connect" when not linked; when linked, the account with a
 * Disconnect button, the plan, and "Import followed artists", which opens
 * the checkbox picker with a pinned Import bar. Drives off
 * `useSpotifyConnection` (`lib/spotify-connection.ts`).
 *
 * The mockup draws per-artist Follow buttons and "Follow all"; the app's
 * real flow is the select-then-import picker (`useSpotifyImport`), kept
 * here with every control (filter, select / deselect all, cancel, import).
 *
 * The Hype playlist tap on Show detail still presents the
 * `SpotifyConnectSheet` inline; this screen is the "manage from
 * Preferences" affordance.
 */

import React from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Download, Music } from '@/lib/icons';

import { ExternalSourceDisclaimer } from '../../components/ExternalSourceDisclaimer';
import { FeatureGate } from '../../components/FeatureGate';
import { SpotifyConnectSheet } from '../../components/SpotifyConnectSheet';
import { OfflineEmptyState } from '../../components/OfflineEmptyState';
import { SpotifyImportPicker } from '../../components/spotify-import/SpotifyImportPicker';
import { Button } from '../../components/design-system';
import {
  SettingsRow,
  SettingsScreen,
  SettingsSection,
  SettingsTag,
  SettingsTextButton,
} from '../../components/settings/SettingsList';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { useNetwork } from '@/lib/network';
import { useSpotifyConnection } from '@/lib/spotify-connection';
import { useSpotifyImport } from '@/lib/spotify-import/useSpotifyImport';
import { useFeedback } from '@/lib/feedback';
import { trpc } from '@/lib/trpc';

/**
 * Route entry. Spotify is a per-account switch: without it the screen shows
 * one neutral line and the connect / import flow below never mounts.
 */
export default function SpotifyIntegrationRoute(): React.JSX.Element {
  return (
    <FeatureGate feature="spotify" title="Spotify">
      <SpotifyIntegrationScreen />
    </FeatureGate>
  );
}

function SpotifyIntegrationScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const network = useNetwork();
  const utils = trpc.useUtils();

  const {
    connection,
    sheetOpen,
    closeSheet,
    startConnect,
    busy,
    error,
    requireConnection,
  } = useSpotifyConnection();
  const { showToast } = useFeedback();
  const importFlow = useSpotifyImport({
    onImported: ({ count }) => {
      showToast({
        kind: 'success',
        text:
          count > 0
            ? `Imported ${count} artist${count === 1 ? '' : 's'}`
            : 'Nothing new to import',
      });
      if (count > 0) router.push('/artists');
    },
  });
  const disconnect = trpc.spotify.disconnect.useMutation({
    onSuccess: async () => {
      // Drop any in-flight import state so the picker doesn't stay open
      // after the connection is gone.
      importFlow.reset();
      await utils.spotify.connectionStatus.invalidate();
    },
  });

  const onConnect = React.useCallback(() => {
    void requireConnection(() => undefined);
  }, [requireConnection]);

  const onDisconnect = React.useCallback(() => {
    Alert.alert(
      'Disconnect Spotify',
      'Showbook will stop accessing your Spotify library. You can reconnect any time.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () => {
            void disconnect.mutateAsync();
          },
        },
      ],
    );
  }, [disconnect]);

  const picking = importFlow.phase === 'picking' || importFlow.phase === 'importing';
  const importing = importFlow.phase === 'importing';
  const accountName =
    connection.status === 'connected'
      ? (connection.displayName ?? connection.spotifyUserId ?? 'Spotify')
      : null;

  const renderBody = (): React.JSX.Element => {
    if (!network.online) {
      // OAuth needs the in-app browser → web callback → custom scheme hop,
      // none of which works offline, so the Connect / Disconnect buttons hide.
      return (
        <View style={styles.state}>
          <OfflineEmptyState
            title="Connect Spotify when online"
            subtitle="The Spotify handshake needs a live connection. Try again when you're back online."
          />
        </View>
      );
    }
    if (connection.status === 'loading') {
      return (
        <View style={styles.state}>
          <ActivityIndicator color={colors.muted} />
        </View>
      );
    }
    if (connection.status === 'disconnected') {
      return (
        <SettingsSection style={styles.first}>
          <View style={styles.cardBody}>
            <Music size={22} color={colors.ink} strokeWidth={1.8} />
            <Text style={[styles.cardTitle, { color: colors.ink }]}>Connect Spotify</Text>
            <Text style={[styles.cardText, { color: colors.muted }]}>
              Showbook uses Spotify to make playlists, identify songs, and surface stats about
              your shows.
            </Text>
            <ExternalSourceDisclaimer source="spotify" />
            <Button
              label="Connect Spotify"
              size="lg"
              fullWidth
              onPress={onConnect}
              testID="spotify-connect-primary"
              style={styles.cta}
            />
          </View>
        </SettingsSection>
      );
    }
    if (picking) {
      return (
        <View style={[styles.picker, { backgroundColor: colors.surface }]}>
          <View style={[styles.pickerHeader, { borderBottomColor: colors.rule }]}>
            <Text style={[styles.pickerTitle, { color: colors.ink }]}>Import followed artists</Text>
            <SettingsTextButton
              label="Cancel"
              onPress={importFlow.reset}
              disabled={importing}
              accessibilityLabel="Cancel import"
            />
          </View>
          <SpotifyImportPicker flow={importFlow} />
        </View>
      );
    }
    return (
      <>
        <SettingsSection style={styles.first}>
          <SettingsRow
            icon={Music}
            label={`as ${accountName}`}
            detail={connection.product ? `Plan · ${connection.product}` : null}
            accessory={
              <View style={styles.statusControls}>
                <SettingsTag label="Connected" />
                <SettingsTextButton
                  label={disconnect.isPending ? 'Disconnecting…' : 'Disconnect'}
                  danger
                  onPress={onDisconnect}
                  disabled={disconnect.isPending}
                  testID="spotify-disconnect-primary"
                />
              </View>
            }
            wrap
          />
        </SettingsSection>
        <SettingsSection title="Followed artists">
          <View style={styles.cardBody}>
            <Text style={[styles.cardText, { color: colors.muted }]}>
              Showbook uses Spotify to import the artists you follow, make playlists, identify
              songs, and surface stats about your shows.
            </Text>
            <ExternalSourceDisclaimer source="spotify" />
            {importFlow.importedCount !== null ? (
              <Text style={[styles.cardText, { color: colors.positive }]}>
                Imported {importFlow.importedCount} artist
                {importFlow.importedCount === 1 ? '' : 's'}.
              </Text>
            ) : null}
            <Button
              label="Import followed artists"
              size="lg"
              fullWidth
              loading={importFlow.phase === 'loading'}
              leftIcon={<Download size={18} color={colors.accentText} strokeWidth={2} />}
              onPress={importFlow.loadArtists}
              testID="spotify-import-artists"
              style={styles.cta}
            />
          </View>
        </SettingsSection>
      </>
    );
  };

  const footer =
    network.online && connection.status === 'connected' && picking ? (
      <View style={styles.footer}>
        {importFlow.error ? (
          <Text style={[styles.error, { color: colors.danger }]} numberOfLines={2}>
            {importFlow.error}
          </Text>
        ) : null}
        <Button
          label={`Import ${importFlow.counts.selected} artist${importFlow.counts.selected === 1 ? '' : 's'}`}
          size="lg"
          fullWidth
          loading={importing}
          disabled={importFlow.counts.selected === 0 || importing}
          onPress={importFlow.submitImport}
          accessibilityLabel="Import selected"
          testID="spotify-import-submit"
        />
      </View>
    ) : undefined;

  return (
    <>
      <SettingsScreen
        title="Spotify"
        subtitle="Follow the artists you listen to"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
        body={picking ? 'fill' : 'scroll'}
        footer={footer}
      >
        {renderBody()}
      </SettingsScreen>
      <SpotifyConnectSheet
        open={sheetOpen}
        ctaLabel="Connect Spotify so Showbook can build playlists and identify songs."
        error={error}
        busy={busy}
        onConnect={() => {
          void startConnect();
        }}
        onClose={closeSheet}
      />
    </>
  );
}

const styles = StyleSheet.create({
  first: { marginTop: 8 },
  state: { minHeight: 360, alignItems: 'center', justifyContent: 'center' },
  cardBody: { padding: 20, gap: 10 },
  cardTitle: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  cardText: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 21,
  },
  cta: { marginTop: 6 },
  statusControls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  picker: {
    flex: 1,
    minHeight: 0,
    marginTop: 8,
    marginBottom: 12,
    borderRadius: RADII.lg,
    overflow: 'hidden',
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerTitle: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  footer: { gap: 8 },
  error: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
});
