/**
 * PreviewMiniPlayer — floating capsule that surfaces whatever 30-second
 * preview is currently playing. Mounted once near the top of the
 * provider tree so it stays visible across navigation between the show
 * detail, song detail, and artist detail screens; tapping the capsule
 * (or letting the clip end naturally) stops playback and hides the
 * capsule on its own.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/lib/theme';
import { FLOAT_SHADOW, RADII } from '@/lib/theme-utils';
import { usePreviewPlayer } from '@/lib/preview-player-provider';

export function PreviewMiniPlayer(): React.JSX.Element | null {
  const ctx = usePreviewPlayer();
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();

  if (!ctx) return null;
  if (!ctx.state.isPlaying) return null;

  const label = ctx.state.currentLabel ?? 'Preview';
  // Sit above the home indicator and any tab bar (~49 px). Without the
  // offset the capsule overlaps the iOS bottom edge on notched devices.
  const bottom = Math.max(insets.bottom, 8) + 60;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.host, { bottom }]}
      testID="preview-mini-player-host"
    >
      <Pressable
        onPress={() => {
          void ctx.controller.stop();
        }}
        accessibilityRole="button"
        accessibilityLabel={`Stop preview — ${label}`}
        testID="preview-mini-player"
        style={({ pressed }) => [
          styles.capsule,
          {
            backgroundColor: pressed ? tokens.colors.surfaceHover : tokens.colors.float,
            borderColor: tokens.colors.rule,
          },
        ]}
      >
        <View
          style={[styles.stopDisc, { backgroundColor: tokens.colors.accent }]}
        >
          <View style={[styles.stopGlyph, { backgroundColor: tokens.colors.accentText }]} />
        </View>
        <Text
          style={[styles.label, { color: tokens.colors.ink }]}
          numberOfLines={1}
        >
          {label}
        </Text>
      </Pressable>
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
    fontFamily: 'Geist Sans 700',
    fontSize: 14,
    flexShrink: 1,
  },
});
