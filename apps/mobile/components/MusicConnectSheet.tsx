/**
 * MusicConnectSheet — mobile mirror of
 * `apps/web/components/music/MusicConnectModal.tsx`. Bottom-sheet
 * presentation via the existing `Sheet` primitive; same single-button
 * UX (Connect · Not now). Drives off `useSpotifyConnection` or
 * `useAppleMusicConnection`; render it anywhere a feature needs one of them.
 *
 * Datebook: sentence-case copy, the Button primitive for both actions.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Music } from '@/lib/icons';

import { ExternalSourceDisclaimer } from './ExternalSourceDisclaimer';
import { Sheet } from './Sheet';
import { Button } from './design-system';
import { MUSIC_SERVICE_NAME, type MusicService } from '@/lib/account-access';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';

export interface MusicConnectSheetProps {
  service: MusicService;
  open: boolean;
  /** Inline copy explaining what the user is about to do. */
  ctaLabel?: string;
  /** Last error from the connect attempt. */
  error?: string | null;
  /** True while the OAuth in-app browser is open. Disables the connect button. */
  busy?: boolean;
  onConnect: () => void;
  onClose: () => void;
}

export function MusicConnectSheet({
  service,
  open,
  ctaLabel,
  error,
  busy,
  onConnect,
  onClose,
}: MusicConnectSheetProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const testPrefix = service === 'spotify' ? 'spotify' : 'apple-music';
  const name = MUSIC_SERVICE_NAME[service];

  return (
    <Sheet open={open} onClose={onClose} fit estimatedContentHeight={440}>
      <View style={styles.container}>
        <View style={styles.iconRow}>
          <Music size={20} color={colors.ink} />
          <Text style={[styles.title, { color: colors.ink }]}>Connect {name}</Text>
        </View>

        <Text style={[styles.body, { color: colors.ink }]}>
          {ctaLabel ??
            `Showbook uses ${name} to make playlists and match your songs and artists. Connect once and we'll handle the rest.`}
        </Text>

        <ExternalSourceDisclaimer source={service} />

        <Button
          label={busy ? 'Connecting…' : `Connect ${name}`}
          size="lg"
          fullWidth
          onPress={onConnect}
          disabled={busy}
          testID={`${testPrefix}-connect-button`}
        />

        {error ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
            {error}
          </Text>
        ) : null}

        <Button
          label="Not now"
          variant="ghost"
          fullWidth
          onPress={onClose}
          testID={`${testPrefix}-connect-cancel`}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 16,
    gap: 14,
  },
  iconRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  body: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 21,
  },
  error: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
});
