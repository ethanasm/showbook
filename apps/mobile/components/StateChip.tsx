/**
 * StateChip — compact status label for a show's lifecycle state.
 *
 * Renders null for 'past' (no chip needed per design).
 * Datebook `.tag`: filled, never outlined. Ticketed is `positive` text on
 * `surfaceRaised` (web `.dbk-tag--positive`); watching and wishlist are
 * `muted` on `surfaceRaised` (`.dbk-tag--neutral`).
 * Note: ShowState from @showbook/shared has: past | ticketed | watching.
 * 'wishlist' is a display-only state used in the UI (not yet in the DB enum);
 * we accept it as a string union extension here for forward-compat.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Check, Eye, Bookmark } from 'lucide-react-native';
import { useTheme, type ColorTokens, type ShowState } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';

// Extended state includes wishlist for UI display
type ChipState = ShowState | 'wishlist';

interface StateChipProps {
  state: ChipState;
  /**
   * `default` — themed pill (yellow accent for ticketed, outlined for
   * watching/wishlist). Used on the app shell where the chip sits on a
   * solid surface.
   * `onPhoto` — mirrors the show-detail hero treatment: ticketed becomes
   * a solid white pill with dark text, watching/wishlist become dark
   * frosted-glass pills. Picks a legible look against arbitrary photos.
   */
  tone?: 'default' | 'onPhoto';
}

// Module-scope interface — not rebuilt per render
interface ChipConfig {
  label: string;
  bg: string;
  textColor: string;
  borderColor?: string;
  icon: React.JSX.Element;
}

function getChipConfig(
  state: Exclude<ChipState, 'past'>,
  colors: ColorTokens,
  onPhoto: boolean,
): ChipConfig {
  switch (state) {
    case 'ticketed':
      return onPhoto
        ? {
            label: 'TICKETED',
            bg: '#fff',
            textColor: '#1a1a1a',
            icon: <Check size={9} color="#1a1a1a" strokeWidth={2.5} />,
          }
        : {
            label: 'TICKETED',
            bg: colors.surfaceRaised,
            textColor: colors.positive,
            icon: <Check size={9} color={colors.positive} strokeWidth={2.5} />,
          };
    case 'watching':
      return onPhoto
        ? {
            label: 'WATCHING',
            bg: 'rgba(0,0,0,0.42)',
            textColor: '#fff',
            borderColor: 'rgba(255,255,255,0.32)',
            icon: <Eye size={9} color="#fff" strokeWidth={2.5} />,
          }
        : {
            label: 'WATCHING',
            bg: colors.surfaceRaised,
            textColor: colors.muted,
            icon: <Eye size={9} color={colors.muted} strokeWidth={2.5} />,
          };
    case 'wishlist':
      return onPhoto
        ? {
            label: 'WISHLIST',
            bg: 'rgba(0,0,0,0.42)',
            textColor: '#fff',
            borderColor: 'rgba(255,255,255,0.32)',
            icon: <Bookmark size={9} color="#fff" strokeWidth={2.5} />,
          }
        : {
            label: 'WISHLIST',
            bg: colors.surfaceRaised,
            textColor: colors.muted,
            icon: <Bookmark size={9} color={colors.muted} strokeWidth={2.5} />,
          };
  }
}

export function StateChip({ state, tone = 'default' }: StateChipProps): React.JSX.Element | null {
  const { tokens } = useTheme();
  const { colors } = tokens;

  if (state === 'past') return null;

  const chip = getChipConfig(state, colors, tone === 'onPhoto');

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: chip.bg,
          borderColor: chip.borderColor ?? 'transparent',
          borderWidth: chip.borderColor ? 1 : 0,
        },
      ]}
    >
      {chip.icon}
      <Text style={[styles.label, { color: chip.textColor }]}>{chip.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: RADII.pill,
    paddingVertical: 2,
    paddingHorizontal: 9,
    alignSelf: 'flex-start',
  },
  label: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 10.5 * 0.06, // 0.06em
    textTransform: 'uppercase',
  },
});
