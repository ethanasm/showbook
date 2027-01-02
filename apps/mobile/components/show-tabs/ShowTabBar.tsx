/**
 * ShowTabBar (mobile): Overview, Setlist, Media and Notes as pills that share
 * the row, in the same order before and after the show.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { SHOW_TAB_KEYS, type ShowTabKey } from '@/lib/setlist-intel';

const TAB_LABELS: Record<ShowTabKey, string> = {
  overview: 'Overview',
  setlist: 'Setlist',
  media: 'Media',
  notes: 'Notes',
};

export interface ShowTabBarProps {
  active: ShowTabKey;
  onSelect: (next: ShowTabKey) => void;
  /** Tabs to omit from the bar (e.g. `setlist` for non-concert shows). */
  hiddenTabs?: readonly ShowTabKey[];
  testID?: string;
}

export function ShowTabBar({
  active,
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
        {visibleTabs.map((key) => {
          const isActive = key === active;
          return (
            <Pressable
              key={key}
              onPress={() => onSelect(key)}
              accessibilityRole="tab"
              aria-selected={isActive}
              accessibilityLabel={TAB_LABELS[key]}
              testID={`show-tab-${key}`}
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
              <Text numberOfLines={1} style={[styles.label, { color: isActive ? colors.bg : colors.ink }]}>
                {TAB_LABELS[key]}
              </Text>
            </Pressable>
          );
        })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', gap: 6, paddingVertical: 10 },
  // Equal shares of what is left over, so a long word keeps its room.
  tab: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 44,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADII.pill,
  },
  label: { fontFamily: 'Figtree 700', fontSize: 14, lineHeight: 18 },
});
