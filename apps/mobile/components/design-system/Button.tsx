/**
 * Button — pill-shaped action button matching the rest of the
 * pill-and-chip visual language (KindChip, StateChip, FilterChip,
 * EmptyState CTA). Replaces the rounded-rectangle inline buttons that
 * each screen was defining with `borderRadius: 8` or `12`.
 *
 * Datebook: pills, filled not outlined.
 *
 * Variants:
 *   - `primary`  — accent fill, accentText label (default)
 *   - `secondary`— soft `surfaceRaised` fill, ink label
 *   - `ghost`    — no fill, ink label (the quieter cancel / destructive
 *                  companion to a primary)
 *
 * Sizes:
 *   - `sm` — chip-adjacent (36pt tall, hitSlop takes the target to 44)
 *   - `md` — default action button (44pt)
 *   - `lg` — hero CTA (52pt)
 *
 * `leftIcon` slot accepts a node rendered to the left of the label.
 * `loading` swaps the label for an ActivityIndicator; the icon still
 * collapses so the button width stays steady.
 */

import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Spinner replaces the label and locks the button until cleared. */
  loading?: boolean;
  disabled?: boolean;
  /** Optional leading node (typically a lucide icon at 16pt). */
  leftIcon?: React.ReactNode;
  /** The same on the other side: an arrow onwards. */
  rightIcon?: React.ReactNode;
  /** How many lines the label may take. More than one for a label that must never be cut, such as a price. */
  lines?: number;
  /** Stretches the button to fill its parent's cross-axis width. */
  fullWidth?: boolean;
  /**
   * Red label on non-primary variants. No-op on `primary`
   * (destructive actions never use the accent fill).
   */
  danger?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
}

const SIZE: Record<
  ButtonSize,
  { padV: number; padH: number; minH: number; font: number; iconGap: number; slop: number }
> = {
  sm: { padV: 6, padH: 14, minH: 36, font: TYPE_RAMP.bodySmall.fontSize, iconGap: 6, slop: 4 },
  md: { padV: 10, padH: 20, minH: 44, font: TYPE_RAMP.body.fontSize, iconGap: 8, slop: 0 },
  lg: { padV: 14, padH: 24, minH: 52, font: TYPE_RAMP.body.fontSize, iconGap: 10, slop: 0 },
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  leftIcon,
  rightIcon,
  lines = 1,
  fullWidth = false,
  danger = false,
  style,
  testID,
  accessibilityLabel,
}: ButtonProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const sizeStyle = SIZE[size];

  const dangerActive = danger && variant !== 'primary';

  const bg =
    variant === 'primary'
      ? colors.accent
      : variant === 'secondary'
        ? colors.surfaceRaised
        : 'transparent';
  const fg = dangerActive
    ? colors.danger
    : variant === 'primary'
      ? colors.accentText
      : colors.ink;

  const isLocked = disabled || loading;

  return (
    <Pressable
      onPress={onPress}
      disabled={isLocked}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isLocked, busy: loading }}
      testID={testID}
      hitSlop={sizeStyle.slop || undefined}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: pressed && variant !== 'primary' ? colors.surfaceHover : bg,
          paddingVertical: sizeStyle.padV,
          paddingHorizontal: sizeStyle.padH,
          minHeight: sizeStyle.minH,
          gap: sizeStyle.iconGap,
          opacity: isLocked ? 0.5 : pressed && variant === 'primary' ? 0.85 : 1,
        },
        fullWidth && styles.fullWidth,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg} />
      ) : (
        <>
          {leftIcon ? <View style={styles.icon}>{leftIcon}</View> : null}
          <Text
            numberOfLines={lines}
            style={[styles.label, { color: fg, fontSize: sizeStyle.font }]}
          >
            {label}
          </Text>
          {rightIcon ? <View style={styles.icon}>{rightIcon}</View> : null}
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADII.pill,
    alignSelf: 'flex-start',
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
  label: { flexShrink: 1, textAlign: 'center', fontFamily: 'Figtree 700' },
  icon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
