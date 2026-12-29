/**
 * The manage screen for one music service, behind `/integrations/spotify` and
 * `/integrations/apple-music`. Datebook layout (plan Task 4.7, mockup
 * `C-Mobile-Spotify`): "Connect" when not linked; when linked, the account
 * with a Disconnect button and the artist import, which opens the checkbox
 * picker with a pinned Import bar.
 */

import React from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Download, Music } from '@/lib/icons';

import { ExternalSourceDisclaimer } from './ExternalSourceDisclaimer';
import { MusicConnectSheet } from './MusicConnectSheet';
import { OfflineEmptyState } from './OfflineEmptyState';
import { ArtistImportPicker } from './artist-import/ArtistImportPicker';
import { Button } from './design-system';
import {
  SettingsRow,
  SettingsScreen,
  SettingsSection,
  SettingsTag,
  SettingsTextButton,
} from './settings/SettingsList';
import { MUSIC_SERVICE_NAME, type MusicService } from '@/lib/account-access';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { useNetwork } from '@/lib/network';
import { useArtistImport } from '@/lib/artist-import/useArtistImport';
import { useFeedback } from '@/lib/feedback';

/** What each service lets us read, in the words of the import section. */
const COPY: Record<MusicService, { section: string; importLabel: string; importText: string }> = {
  spotify: {
    section: 'Followed artists',
    importLabel: 'Import followed artists',
    importText:
      'Showbook uses Spotify to import the artists you follow, make playlists, identify songs, and surface stats about your shows.',
  },
  appleMusic: {
    section: 'Artists in your library',
    importLabel: 'Choose artists to follow',
    importText:
      'Showbook uses Apple Music to make playlists, add songs you pick to your library, and find artists you might want to follow here.',
  },
};

export interface MusicIntegrationConnection {
  status: 'loading' | 'disconnected' | 'connected';
  /** "as ethan", "Connected account"; the row's label once connected. */
  accountLabel: string;
  accountDetail?: string | null;
  sheetOpen: boolean;
  closeSheet: () => void;
  startConnect: () => Promise<void>;
  busy: boolean;
  error: string | null;
  requireConnection: (action: () => void) => Promise<void>;
}

export function MusicIntegrationScreen({
  service,
  connection,
  disconnect,
}: {
  service: MusicService;
  connection: MusicIntegrationConnection;
  disconnect: { run: () => Promise<unknown>; isPending: boolean };
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const network = useNetwork();
  const name = MUSIC_SERVICE_NAME[service];
  const copy = COPY[service];
  const testPrefix = service === 'spotify' ? 'spotify' : 'apple-music';
  const { sheetOpen, closeSheet, startConnect, busy, error, requireConnection } = connection;
  const { showToast } = useFeedback();
  const importFlow = useArtistImport(service, {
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
  const onConnect = React.useCallback(() => {
    void requireConnection(() => undefined);
  }, [requireConnection]);

  const onDisconnect = React.useCallback(() => {
    Alert.alert(
      `Disconnect ${name}`,
      `Showbook will stop accessing your ${name} library. You can reconnect any time.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () => {
            // Drop an open picker along with the connection.
            void disconnect.run().then(importFlow.reset);
          },
        },
      ],
    );
  }, [disconnect, importFlow.reset, name]);

  const picking = importFlow.phase === 'picking' || importFlow.phase === 'importing';
  const importing = importFlow.phase === 'importing';

  const renderBody = (): React.JSX.Element => {
    if (!network.online) {
      // OAuth needs the in-app browser → web callback → custom scheme hop,
      // none of which works offline, so the Connect / Disconnect buttons hide.
      return (
        <View style={styles.state}>
          <OfflineEmptyState
            title={`Connect ${name} when online`}
            subtitle="The handshake needs a live connection. Try again when you're back online."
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
            <Text style={[styles.cardTitle, { color: colors.ink }]}>Connect {name}</Text>
            <Text style={[styles.cardText, { color: colors.muted }]}>
              {copy.importText}
            </Text>
            <ExternalSourceDisclaimer source={service} />
            <Button
              label={`Connect ${name}`}
              size="lg"
              fullWidth
              onPress={onConnect}
              testID={`${testPrefix}-connect-primary`}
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
            <Text style={[styles.pickerTitle, { color: colors.ink }]}>{copy.importLabel}</Text>
            <SettingsTextButton
              label="Cancel"
              onPress={importFlow.reset}
              disabled={importing}
              accessibilityLabel="Cancel import"
            />
          </View>
          <ArtistImportPicker flow={importFlow} />
        </View>
      );
    }
    return (
      <>
        <SettingsSection style={styles.first}>
          <SettingsRow
            icon={Music}
            label={connection.accountLabel}
            detail={connection.accountDetail ?? null}
            accessory={
              <View style={styles.statusControls}>
                <SettingsTag label="Connected" />
                <SettingsTextButton
                  label={disconnect.isPending ? 'Disconnecting…' : 'Disconnect'}
                  danger
                  onPress={onDisconnect}
                  disabled={disconnect.isPending}
                  testID={`${testPrefix}-disconnect-primary`}
                />
              </View>
            }
            wrap
          />
        </SettingsSection>
        <SettingsSection title={copy.section}>
          <View style={styles.cardBody}>
            <Text style={[styles.cardText, { color: colors.muted }]}>
              {copy.importText}
            </Text>
            <ExternalSourceDisclaimer source={service} />
            {importFlow.importedCount !== null ? (
              <Text style={[styles.cardText, { color: colors.positive }]}>
                Imported {importFlow.importedCount} artist
                {importFlow.importedCount === 1 ? '' : 's'}.
              </Text>
            ) : null}
            <Button
              label={copy.importLabel}
              size="lg"
              fullWidth
              loading={importFlow.phase === 'loading'}
              leftIcon={<Download size={18} color={colors.accentText} strokeWidth={2} />}
              onPress={importFlow.loadArtists}
              testID={`${testPrefix}-import-artists`}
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
          testID={`${testPrefix}-import-submit`}
        />
      </View>
    ) : undefined;

  return (
    <>
      <SettingsScreen
        title={name}
        subtitle="Follow the artists you listen to"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
        body={picking ? 'fill' : 'scroll'}
        footer={footer}
      >
        {renderBody()}
      </SettingsScreen>
      <MusicConnectSheet
        service={service}
        open={sheetOpen}
        ctaLabel={`Connect ${name} so Showbook can build playlists and match your songs.`}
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
