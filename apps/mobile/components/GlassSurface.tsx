/**
 * GlassSurface — a Liquid Glass panel on iOS 26+, today's solid surface
 * everywhere else.
 *
 * With glass (`useGlassSurfaces` in lib/liquid-glass.ts: iOS 26+, Reduce
 * Transparency off) it renders `expo-glass-effect`'s `GlassView`, pinned
 * to the app's theme (`colorScheme`), since the app has its own light /
 * dark toggle that can disagree with the system. Without glass it renders
 * a plain `View` with `fallbackColor` as its background, so Android, the
 * Expo web bundle and older iOS keep the Datebook look unchanged.
 *
 * Use it for controls and chrome that float over content (map controls,
 * top-bar buttons, sheets). Content surfaces (cards, list rows) stay
 * opaque.
 */

import React from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { GlassView } from 'expo-glass-effect';
import { useTheme } from '@/lib/theme';
import { useGlassSurfaces } from '@/lib/liquid-glass';

export interface GlassSurfaceProps extends ViewProps {
  /** Background when glass is off: the surface the control has today. */
  fallbackColor: string;
  /** Glass tint. Unset keeps the system's neutral glass. */
  tintColor?: string;
  /** Interactive glass (press highlight and flex) for buttons and chips. */
  interactive?: boolean;
  /** Extra style applied only when glass is off (borders, shadows). */
  fallbackStyle?: StyleProp<ViewStyle>;
  /** Extra style applied only when glass is on. */
  glassStyle?: StyleProp<ViewStyle>;
}

export function GlassSurface({
  fallbackColor,
  tintColor,
  interactive = false,
  fallbackStyle,
  glassStyle,
  style,
  children,
  ...rest
}: GlassSurfaceProps): React.JSX.Element {
  const glass = useGlassSurfaces();
  const { mode } = useTheme();
  if (glass) {
    return (
      <GlassView
        {...rest}
        glassEffectStyle="regular"
        colorScheme={mode}
        tintColor={tintColor}
        isInteractive={interactive}
        style={[style, glassStyle]}
      >
        {children}
      </GlassView>
    );
  }
  return (
    <View {...rest} style={[style, { backgroundColor: fallbackColor }, fallbackStyle]}>
      {children}
    </View>
  );
}
