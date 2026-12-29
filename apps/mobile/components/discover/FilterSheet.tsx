/**
 * FilterSheet — one Discover filter as a sheet (phone and medium widths; on
 * tablet the Following panel holds the same list). Picks apply as they are
 * ticked, and the button at the bottom says how many shows they leave.
 *
 * "Follow another" and a row's More both lead to another sheet. They run
 * once this one has gone (`onClosed`), since iOS can't present one modal
 * over another that is still closing.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { FACET_COPY } from '@showbook/shared';
import { Plus } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import { Sheet } from '../Sheet';
import { FacetList, type FacetListProps } from './FacetList';

export function FilterSheet({
  open,
  onClose,
  resultCount,
  onFollow,
  onActions,
  ...list
}: FacetListProps & {
  open: boolean;
  onClose: () => void;
  /** Shows left with every filter applied. */
  resultCount: number;
  onFollow: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const copy = FACET_COPY[list.facet];
  const next = React.useRef<(() => void) | null>(null);
  const leaveTo = (action: () => void): void => {
    next.current = action;
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      onClosed={() => {
        const action = next.current;
        next.current = null;
        action?.();
      }}
      snapPoints={['78%']}
    >
      <View style={styles.body} testID={`discover-menu-${list.facet}`}>
        <View style={styles.head}>
          <Text style={[styles.title, { color: colors.ink }]} accessibilityRole="header">
            {`Filter by ${copy.one}`}
          </Text>
          {list.value !== null ? (
            <Pressable
              onPress={() => {
                void hapticSelection();
                list.onChange(null);
              }}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={`Clear ${copy.one} filter`}
              testID={`discover-menu-${list.facet}-clear`}
            >
              <Text style={[styles.clear, { color: colors.accentStrong }]}>Clear</Text>
            </Pressable>
          ) : null}
        </View>
        <View style={styles.list}>
          <FacetList {...list} onActions={(option) => leaveTo(() => onActions(option))} />
        </View>
        <Pressable
          onPress={() => {
            void hapticSelection();
            leaveTo(onFollow);
          }}
          accessibilityRole="button"
          testID={`discover-follow-${list.facet}`}
          style={({ pressed }) => [
            styles.follow,
            pressed && { backgroundColor: colors.surfaceRaised },
          ]}
        >
          <Plus size={18} color={colors.accentStrong} strokeWidth={2.4} />
          <Text style={[styles.followLabel, { color: colors.ink }]}>
            {list.options.length === 0
              ? `Follow ${copy.article} ${copy.one}`
              : `Follow another ${copy.one}`}
          </Text>
        </Pressable>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          testID="discover-menu-done"
          style={({ pressed }) => [
            styles.done,
            { backgroundColor: colors.ink, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          <Text style={[styles.doneLabel, { color: colors.bg }]}>
            {resultCount === 1 ? 'Show 1 show' : `Show ${resultCount} shows`}
          </Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 8,
    paddingBottom: 12,
  },
  title: {
    flex: 1,
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  clear: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  list: {
    flex: 1,
    minHeight: 0,
  },
  follow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: RADII.sm,
  },
  followLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  done: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    marginTop: 6,
    marginHorizontal: 6,
    borderRadius: RADII.pill,
  },
  doneLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 15,
  },
});
