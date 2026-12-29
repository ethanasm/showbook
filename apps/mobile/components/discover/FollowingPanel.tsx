/**
 * FollowingPanel — the tablet Discover side panel: everything the feed is
 * built from, one kind at a time behind a Venues / Artists / Regions
 * control. It is the tablet's filter menu: ticking entries narrows the list
 * beside it, and each one's action sheet (unfollow, rename) sits behind
 * long-press and its More button.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { FACET_COPY, type FacetKey } from '@showbook/shared';
import { Plus } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import { SegmentedControl } from '../SegmentedControl';
import { FacetList, type FacetListProps } from './FacetList';

export const FOLLOWING_PANEL_WIDTH = 340;

const SECTIONS: { value: FacetKey; label: string }[] = [
  { value: 'venues', label: 'Venues' },
  { value: 'artists', label: 'Artists' },
  { value: 'regions', label: 'Regions' },
];

export function FollowingPanel({
  onSectionChange,
  onFollow,
  ...list
}: FacetListProps & {
  onSectionChange: (key: FacetKey) => void;
  onFollow: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const copy = FACET_COPY[list.facet];

  return (
    <View
      style={[styles.panel, { backgroundColor: colors.surface }]}
      testID="discover-following-panel"
      accessibilityLabel="Following"
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>
          Following{' '}
          <Text style={[styles.count, { color: colors.muted }]}>{list.options.length}</Text>
        </Text>
        <Pressable
          onPress={() => {
            void hapticSelection();
            onFollow();
          }}
          accessibilityRole="button"
          accessibilityLabel={`Follow ${copy.article} ${copy.one}`}
          testID={`discover-follow-${list.facet}`}
          hitSlop={{ top: 4, bottom: 4 }}
          style={({ pressed }) => [
            styles.add,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
          ]}
        >
          <Plus size={16} color={colors.accentStrong} strokeWidth={2.4} />
          <Text style={[styles.addLabel, { color: colors.ink }]}>{`Follow ${copy.one}`}</Text>
        </Pressable>
      </View>
      <View style={styles.sections}>
        <SegmentedControl<FacetKey>
          value={list.facet}
          onChange={onSectionChange}
          options={SECTIONS}
          testID="discover-following-sections"
        />
      </View>
      {/* Keyed so each kind starts with its own empty search. */}
      <FacetList key={list.facet} {...list} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    width: FOLLOWING_PANEL_WIDTH,
    borderRadius: RADII.lg,
    paddingTop: 14,
    paddingHorizontal: 10,
    marginRight: 16,
    marginBottom: 16,
    alignSelf: 'stretch',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 6,
    paddingBottom: 10,
  },
  title: {
    flex: 1,
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  count: {
    fontFamily: 'Figtree 500',
  },
  add: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: RADII.pill,
  },
  addLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  sections: {
    paddingHorizontal: 4,
    paddingBottom: 10,
  },
});
