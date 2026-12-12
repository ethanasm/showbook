/**
 * ShowTabBar (mobile) — the 4-tab pill row on the show-detail screen
 * (Datebook chips: ink fill when selected, raised surface otherwise). Renders Overview · Setlist · Media · Notes; each
 * label is paired with an optional badge pill (confidence % pre-show,
 * count post-show; photo count; · indicator on Notes).
 *
 * The order is fixed across pre/post show so muscle memory survives.
 * Pulling the bar out of `SegmentedControl` so the per-tab badge can
 * render alongside the label.
 */

import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import {
  SHOW_TAB_KEYS,
  type ShowTabBadges,
  type ShowTabKey,
} from '@/lib/setlist-intel';

const TAB_LABELS: Record<ShowTabKey, string> = {
  overview: 'Overview',
  setlist: 'Setlist',
  media: 'Media',
  notes: 'Notes',
};

export interface ShowTabBarProps {
  active: ShowTabKey;
  badges: ShowTabBadges;
  onSelect: (next: ShowTabKey) => void;
  /** Tabs to omit from the bar (e.g. `setlist` for non-concert shows). */
  hiddenTabs?: readonly ShowTabKey[];
  testID?: string;
}

export function ShowTabBar({
  active,
  badges,
  onSelect,
  hiddenTabs,
  testID,
}: ShowTabBarProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const hidden = new Set(hiddenTabs ?? []);
  const visibleTabs = SHOW_TAB_KEYS.filter((key) => !hidden.has(key));
  return (
    <View testID={testID ?? 'show-tab-bar'} style={[styles.bar, { backgroundColor: colors.bg }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {visibleTabs.map((key) => {
          const isActive = key === active;
          const badge = badges[key];
          return (
            <Pressable
              key={key}
              onPress={() => onSelect(key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              accessibilityLabel={TAB_LABELS[key]}
              testID={`show-tab-${key}`}
              hitSlop={4}
              style={({ pressed }) => [
                styles.tab,
                {
                  backgroundColor: isActive
                    ? colors.ink
                    : pressed
                      ? colors.surfaceHover
                      : colors.surfaceRaised,
                },
              ]}
            >
              <Text style={[styles.label, { color: isActive ? colors.bg : colors.ink }]}>
                {TAB_LABELS[key]}
              </Text>
              {badge != null ? (
                <Text
                  testID={`show-tab-${key}-badge`}
                  style={[styles.badgeText, { color: isActive ? colors.bg : colors.muted }, isActive && styles.badgeActive]}
                >
                  {badge}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    paddingVertical: 12,
  },
  scrollContent: {
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
  },
  label: {
    fontFamily: 'Geist Sans 700',
    fontSize: 14,
    lineHeight: 18,
  },
  badgeText: {
    fontFamily: 'Geist Sans 500',
    fontSize: 14,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  badgeActive: {
    opacity: 0.72,
  },
});
