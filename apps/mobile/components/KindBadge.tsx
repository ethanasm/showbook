/**
 * KindBadge — pill-shaped label for a show's kind (concert, theatre, etc.)
 *
 * Icon mapping (lucide-react-native equivalents for design Unicode placeholders):
 *   concert  ♫  → Music
 *   theatre  🎭 → Drama  (Drama exists in lucide-react-native; Theater is the US spelling variant)
 *   comedy   😂 → Smile
 *   festival ⛺ → Tent
 *
 * Datebook: the default tone is the kind's tint behind its ink
 * (`kindTint` / `kindInk`), which holds 4.5:1 in both themes — the old
 * `kindColor + '22'` alpha wash did not.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Music, Drama, Smile, Tent, Film, HelpCircle } from 'lucide-react-native';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import type { Kind } from '@/lib/theme';

interface KindBadgeProps {
  kind: Kind;
  size?: 'sm' | 'md';
  /**
   * `default` — kind-coloured tint background (used on the app shell).
   * `onPhoto` — translucent white pill with dark text + icon. Stays
   * legible against busy hero photos where the default kindColor tint
   * disappears into the image.
   */
  tone?: 'default' | 'onPhoto';
}

const KIND_LABEL: Record<Kind, string> = {
  concert: 'CONCERT',
  theatre: 'THEATRE',
  comedy: 'COMEDY',
  festival: 'FESTIVAL',
  film: 'FILM',
  unknown: 'UNKNOWN',
};

type LucideIconComponent = React.ComponentType<{
  size?: number;
  color?: string;
  strokeWidth?: number;
}>;

// Exported so the Discover kind-filter dropdown can reuse the same
// {kind → lucide icon} mapping instead of duplicating it.
export const KIND_ICON: Record<Kind, LucideIconComponent> = {
  concert: Music,
  theatre: Drama,
  comedy: Smile,
  festival: Tent,
  film: Film,
  unknown: HelpCircle,
};

export function KindBadge({
  kind,
  size = 'sm',
  tone = 'default',
}: KindBadgeProps): React.JSX.Element {
  const { tokens } = useTheme();
  const IconComponent = KIND_ICON[kind];

  const isSm = size === 'sm';
  const fontSize = isSm ? 10.5 : 12;
  const iconSize = isSm ? 9.5 : 11;
  const paddingVertical = isSm ? 2 : 4;
  const paddingHorizontal = isSm ? 8 : 10;
  const gap = isSm ? 4 : 5;

  const onPhoto = tone === 'onPhoto';
  const backgroundColor = onPhoto ? 'rgba(255,255,255,0.92)' : tokens.kindTint(kind);
  const fg = onPhoto ? '#1a1a1a' : tokens.kindInk(kind);

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor,
          paddingVertical,
          paddingHorizontal,
          gap,
        },
      ]}
    >
      <IconComponent size={iconSize} color={fg} strokeWidth={2.5} />
      <Text
        style={[
          styles.label,
          {
            fontSize,
            color: fg,
            letterSpacing: fontSize * 0.06, // 0.06em equivalent
          },
        ]}
      >
        {KIND_LABEL[kind]}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADII.pill,
    alignSelf: 'flex-start',
  },
  label: {
    fontFamily: 'Geist Sans 600',
    textTransform: 'uppercase',
  },
});
