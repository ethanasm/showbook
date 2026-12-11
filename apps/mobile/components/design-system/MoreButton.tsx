/**
 * MoreButton — the "…" button that opens a row's action sheet on touch.
 *
 * Datebook allows exactly one icon button on a list row, and this is it:
 * secondary row actions live in a sheet, reached by long-press or by this
 * button. Callers pass the same handler the row's long-press uses so both
 * open the identical sheet.
 *
 * `accessibilityLabel` is `More actions for ${label}` (Maestro flows and the
 * Expo Web specs select on it). The hit target is 44×44; the `compact`
 * size (Density compact rows) is a 36pt button with 4pt of hitSlop.
 */

import React from 'react';
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { MoreHorizontal } from 'lucide-react-native';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';

export interface MoreButtonProps {
  /** What the actions are for, usually the row's title ("The Midnight"). */
  label: string;
  onPress: () => void;
  /**
   * `plain` (default) sits on a row surface with no fill. `filled` adds the
   * raised-surface disc, for use on a bare background.
   */
  tone?: 'plain' | 'filled';
  /** `md` (default) is 44pt; `compact` is 36pt plus 4pt hitSlop, for compact rows. */
  size?: 'md' | 'compact';
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export const MORE_BUTTON_SIZE = 44;
export const MORE_BUTTON_COMPACT_SIZE = 36;
const COMPACT_HIT_SLOP = 4;

export function moreButtonLabel(label: string): string {
  return `More actions for ${label}`;
}

export function MoreButton({
  label,
  onPress,
  tone = 'plain',
  size = 'md',
  testID,
  style,
}: MoreButtonProps): React.JSX.Element {
  const compact = size === 'compact';
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={moreButtonLabel(label)}
      testID={testID}
      hitSlop={compact ? COMPACT_HIT_SLOP : undefined}
      onPress={(e) => {
        // On Expo Web the row is often a link; keep the tap from bubbling
        // into it and navigating.
        e?.stopPropagation?.();
        e?.preventDefault?.();
        void hapticSelection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.base,
        compact && styles.compact,
        tone === 'filled' && { backgroundColor: colors.surfaceRaised },
        pressed && { backgroundColor: colors.surfaceHover },
        style,
      ]}
    >
      <MoreHorizontal size={20} color={colors.muted} strokeWidth={2.6} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    width: MORE_BUTTON_SIZE,
    height: MORE_BUTTON_SIZE,
    minWidth: MORE_BUTTON_SIZE,
    minHeight: MORE_BUTTON_SIZE,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  compact: {
    width: MORE_BUTTON_COMPACT_SIZE,
    height: MORE_BUTTON_COMPACT_SIZE,
    minWidth: MORE_BUTTON_COMPACT_SIZE,
    minHeight: MORE_BUTTON_COMPACT_SIZE,
  },
});
