/**
 * SpotifyConnectSheet — mobile mirror of
 * `apps/web/components/spotify/SpotifyConnectModal.tsx`. Bottom-sheet
 * presentation via the existing `Sheet` primitive; same single-button
 * UX (Connect Spotify · Not now). Drives off
 * `apps/mobile/lib/spotify-connection.ts`'s `useSpotifyConnection` hook
 * — render this sheet anywhere a Spotify-using feature is invoked.
 *
 * Datebook: sentence-case copy, the Button primitive for both actions.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Music } from 'lucide-react-native';

import { ExternalSourceDisclaimer } from './ExternalSourceDisclaimer';
import { Sheet } from './Sheet';
import { Button } from './design-system';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';

export interface SpotifyConnectSheetProps {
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

export function SpotifyConnectSheet({
  open,
  ctaLabel,
  error,
  busy,
  onConnect,
  onClose,
}: SpotifyConnectSheetProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;

  return (
    <Sheet open={open} onClose={onClose} fit estimatedContentHeight={440}>
      <View style={styles.container}>
        <View style={styles.iconRow}>
          <Music size={20} color={colors.ink} />
          <Text style={[styles.title, { color: colors.ink }]}>Connect Spotify</Text>
        </View>

        <Text style={[styles.body, { color: colors.ink }]}>
          {ctaLabel ??
            "Showbook uses Spotify to make playlists, identify songs, and surface stats about your shows. Connect once and we'll handle the rest."}
        </Text>

        <ExternalSourceDisclaimer source="spotify" />

        <Button
          label={busy ? 'Connecting…' : 'Connect Spotify'}
          size="lg"
          fullWidth
          onPress={onConnect}
          disabled={busy}
          testID="spotify-connect-button"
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
          testID="spotify-connect-cancel"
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
    fontFamily: 'Geist Sans 400',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 21,
  },
  error: {
    fontFamily: 'Geist Sans 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
});
