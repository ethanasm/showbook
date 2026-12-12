/**
 * TopBar — screen header chrome (mirrors AppHeader in design handoff).
 *
 * Safe area: TopBar renders its own layout but does NOT include SafeAreaView.
 * The parent Stack layout (added in Task 6 root layout) handles the top inset
 * via react-native-safe-area-context. If used outside a Stack, wrap the parent
 * in <SafeAreaView edges={['top']}.
 *
 * Datebook: no bottom rule on either variant (the page `bg` runs straight
 * into the content; rules only separate items inside a surface).
 * Large variant: `TYPE_RAMP.screenTitle` (Figtree 800, 28/32), tight
 * tracking, bottom padding 16.
 * Regular variant: Figtree 700 at the section-title size, bottom padding 12.
 * Eyebrow: the caption ramp in `muted`.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';

export interface TopBarProps {
  title: string;
  eyebrow?: string;
  /** Optional muted line under the title (Shows: "5 upcoming: 2 ticketed, 3 watching"). */
  subtitle?: string;
  rightAction?: React.ReactNode;
  leading?: React.ReactNode;
  large?: boolean;
}

export function TopBar({
  title,
  eyebrow,
  subtitle,
  rightAction,
  leading,
  large = false,
}: TopBarProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;

  return (
    <View
      style={[
        styles.container,
        large ? styles.containerLarge : styles.containerRegular,
        { backgroundColor: colors.bg },
      ]}
    >
      <View style={styles.inner}>
        {/* Leading + title group */}
        <View style={styles.titleGroup}>
          {leading && <View style={styles.leading}>{leading}</View>}
          <View style={styles.titleContent}>
            {eyebrow && (
              <Text style={[styles.eyebrow, { color: colors.muted }]}>{eyebrow}</Text>
            )}
            <Text
              style={[
                large ? styles.titleLarge : styles.titleRegular,
                { color: colors.ink },
              ]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {title}
            </Text>
            {subtitle ? (
              <Text
                style={[styles.subtitle, { color: colors.muted }]}
                numberOfLines={2}
                testID="top-bar-subtitle"
              >
                {subtitle}
              </Text>
            ) : null}
          </View>
        </View>

        {/* Right action slot */}
        {rightAction && <View>{rightAction}</View>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingTop: 8,
    paddingHorizontal: 20,
  },
  containerRegular: {
    paddingBottom: 12,
  },
  containerLarge: {
    paddingBottom: 16,
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 36,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    minWidth: 0,
  },
  leading: {
    flexShrink: 0,
  },
  titleContent: {
    flex: 1,
    minWidth: 0,
  },
  eyebrow: {
    ...TYPE_RAMP.caption,
    fontFamily: 'Geist Sans 600',
    marginBottom: 2,
  },
  titleRegular: {
    fontFamily: 'Geist Sans 700',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
    letterSpacing: TYPE_RAMP.sectionTitle.fontSize * -0.02,
  },
  subtitle: {
    ...TYPE_RAMP.bodySmall,
    fontFamily: 'Geist Sans 500',
    marginTop: 2,
  },
  titleLarge: {
    ...TYPE_RAMP.screenTitle,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035,
  },
});
