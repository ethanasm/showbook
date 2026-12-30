/**
 * PreviewMiniPlayer — floating capsule that surfaces whatever 30-second
 * preview is currently playing. Mounted once near the top of the
 * provider tree so it stays visible across navigation between the show
 * detail, song detail, and artist detail screens; tapping it
 * (or letting the clip end naturally) stops playback and hides the
 * capsule on its own.
 */

import React from 'react';
import { Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SpotifyMark } from './BrandIcons';
import { openInSpotify } from '@/lib/open-playlist';
import { buildSpotifySongSearchPlan } from '@/lib/setlist-intel/spotify-deep-link';
import { useTheme } from '@/lib/theme';
import { FLOAT_SHADOW, RADII } from '@/lib/theme-utils';
import { useAccountAccess } from '@/lib/useAccountAccess';
import { usePreviewPlayer } from '@/lib/preview-player-provider';

const STORE_BADGE = require('../images/apple-music-badge.png') as number;

export function PreviewMiniPlayer(): React.JSX.Element | null {
  const ctx = usePreviewPlayer();
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();
  const { spotify } = useAccountAccess();

  if (!ctx) return null;
  if (!ctx.state.isPlaying) return null;

  const label = ctx.state.currentLabel ?? 'Preview';
  const { currentStoreUrl: storeUrl, currentLabel: title, currentArtist: artist } = ctx.state;
  const showSpotify = spotify && !!title && !!artist;
  // Sit above the home indicator and any tab bar (~49 px). Without the
  // offset the capsule overlaps the iOS bottom edge on notched devices.
  const bottom = Math.max(insets.bottom, 8) + 60;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.host, { bottom }]}
      testID="preview-mini-player-host"
    >
      {/* Two buttons side by side: VoiceOver can't reach one inside another. */}
      <View
        style={[
          styles.capsule,
          // Two links don't fit beside a song title on a phone.
          showSpotify && styles.stacked,
          { backgroundColor: tokens.colors.float, borderColor: tokens.colors.rule },
        ]}
      >
        <Pressable
          onPress={() => {
            void ctx.controller.stop();
          }}
          accessibilityRole="button"
          accessibilityLabel={`Stop preview — ${label}`}
          testID="preview-mini-player"
          style={({ pressed }) => [styles.stop, pressed && styles.pressed]}
        >
          <View style={[styles.stopDisc, { backgroundColor: tokens.colors.accent }]}>
            <View style={[styles.stopGlyph, { backgroundColor: tokens.colors.accentText }]} />
          </View>
          <Text style={[styles.label, { color: tokens.colors.ink }]} numberOfLines={1}>
            {label}
          </Text>
        </Pressable>
        <View style={styles.links}>
          {storeUrl ? (
            // Apple allows a clip only next to a link to the song. The artwork is
            // Apple's: at least 30 high, never restyled.
            <Pressable
              onPress={() => {
                void Linking.openURL(storeUrl).catch(() => undefined);
              }}
              accessibilityRole="link"
              accessibilityLabel={`Listen to ${label} on Apple Music`}
              hitSlop={8}
              testID="preview-store-badge"
            >
              <Image source={STORE_BADGE} style={styles.badge} />
            </Pressable>
          ) : null}
          {showSpotify ? (
            <Pressable
              onPress={() => {
                void openInSpotify(buildSpotifySongSearchPlan(title, artist)).catch(() => undefined);
              }}
              accessibilityRole="link"
              accessibilityLabel={`Open in Spotify: ${title}`}
              hitSlop={8}
              testID="preview-spotify-link"
              style={({ pressed }) => [
                styles.spotify,
                pressed && styles.pressed,
              ]}
            >
              <SpotifyMark size={18} />
              {/* Fixed size, like Apple's badge beside it. */}
              <View>
                <Text allowFontScaling={false} style={styles.spotifyLead}>
                  Open in
                </Text>
                <Text allowFontScaling={false} style={styles.spotifyName}>
                  Spotify
                </Text>
              </View>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  // Datebook floating surface: `float` fill, 1px `rule` ring, the one shadow.
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingLeft: 6,
    paddingRight: 16,
    borderRadius: RADII.pill,
    borderWidth: 1,
    maxWidth: '90%',
    ...FLOAT_SHADOW,
  },
  stacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 4,
    paddingTop: 6,
    paddingBottom: 14,
    paddingLeft: 14,
    paddingRight: 14,
    borderRadius: 24,
  },
  links: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  spotify: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 30,
    paddingLeft: 7,
    paddingRight: 9,
    // Apple's badge can't be restyled, so this one matches it in both themes.
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#a6a6a6',
    backgroundColor: '#000',
  },
  spotifyLead: {
    fontFamily: 'Figtree 500',
    fontSize: 7,
    lineHeight: 8,
    color: '#fff',
  },
  spotifyName: {
    fontFamily: 'Figtree 600',
    fontSize: 13,
    lineHeight: 14,
    color: '#fff',
  },
  stop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    flexShrink: 1,
  },
  pressed: {
    opacity: 0.7,
  },
  badge: {
    width: 103,
    height: 30,
  },
  stopDisc: {
    width: 36,
    height: 36,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopGlyph: {
    width: 12,
    height: 12,
    borderRadius: RADII.none,
  },
  label: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
    flexShrink: 1,
  },
});
