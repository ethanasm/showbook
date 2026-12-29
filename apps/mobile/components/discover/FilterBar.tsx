/**
 * FilterBar — the Discover filters: All, New, then a Venue, Artist and
 * Region menu. A menu's chip reads what it filters by ("Venue", "The Echo",
 * "3 venues") and grows a clear button once it does. On tablet the Following
 * panel is the menu, so a chip shows here only while it filters.
 *
 * The five fit a 390pt phone unfiltered, which is why All carries no count
 * (the summary line below has it); past that the row scrolls.
 */

import React from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, View } from 'react-native';
import {
  EMPTY_SELECTION,
  FACET_COPY,
  FACET_KEYS,
  facetChipLabel,
  isEmptySelection,
  type DiscoverSelection,
  type FacetKey,
} from '@showbook/shared';
import { ChevronDown, X } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';

/** Grows each 36pt chip to a 44pt touch target without changing layout. */
const CHIP_HIT_SLOP = { top: 4, bottom: 4, left: 0, right: 0 } as const;
const ROW_PADDING = 16;

export function FilterBar({
  selection,
  allCount,
  nameOf,
  activeMenusOnly,
  onChange,
  onOpenMenu,
}: {
  selection: DiscoverSelection;
  allCount: number;
  nameOf: (key: FacetKey, id: string) => string | undefined;
  /** Tablet: leave out the menus that aren't filtering. */
  activeMenusOnly: boolean;
  onChange: (next: DiscoverSelection) => void;
  onOpenMenu: (key: FacetKey) => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const all = isEmptySelection(selection);

  // A pick widens its chip, which can push the clear button off the right
  // edge: scroll a chip that just started or changed filtering into view.
  const scrollRef = React.useRef<ScrollViewInstance>(null);
  const view = React.useRef({ x: 0, width: 0 });
  const shown = React.useRef(selection);
  const onChipLayout = (key: FacetKey, x: number, width: number): void => {
    const changed = shown.current[key] !== selection[key];
    shown.current = { ...shown.current, [key]: selection[key] };
    if (!changed || selection[key] === null || view.current.width === 0) return;
    const left = x - ROW_PADDING;
    const right = x + width + ROW_PADDING - view.current.width;
    if (right > view.current.x) scrollRef.current?.scrollTo({ x: right, animated: true });
    else if (left < view.current.x) scrollRef.current?.scrollTo({ x: left, animated: true });
  };
  const fill = (on: boolean, pressed: boolean): string =>
    on ? colors.ink : pressed ? colors.surfaceHover : colors.surfaceRaised;
  const text = (on: boolean): string => (on ? colors.bg : colors.ink);

  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      onLayout={(e) => {
        view.current.width = e.nativeEvent.layout.width;
      }}
      onScroll={(e) => {
        view.current.x = e.nativeEvent.contentOffset.x;
      }}
      scrollEventThrottle={64}
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={styles.scroll}
      contentContainerStyle={styles.row}
      testID="discover-filters"
    >
      <Pressable
        onPress={() => {
          void hapticSelection();
          onChange(EMPTY_SELECTION);
        }}
        hitSlop={CHIP_HIT_SLOP}
        accessibilityRole="button"
        accessibilityState={{ selected: all }}
        accessibilityLabel={`All, ${allCount} shows`}
        testID="discover-filter-all"
        style={({ pressed }) => [
          styles.chip,
          styles.chipPad,
          { backgroundColor: fill(all, pressed) },
        ]}
      >
        <Text style={[styles.label, { color: text(all) }]}>All</Text>
      </Pressable>
      <Pressable
        onPress={() => {
          void hapticSelection();
          onChange({ ...selection, newOnly: !selection.newOnly });
        }}
        hitSlop={CHIP_HIT_SLOP}
        accessibilityRole="button"
        accessibilityState={{ selected: selection.newOnly }}
        accessibilityLabel="New today"
        testID="discover-filter-new"
        style={({ pressed }) => [
          styles.chip,
          styles.chipPad,
          { backgroundColor: fill(selection.newOnly, pressed) },
        ]}
      >
        <Text style={[styles.label, { color: text(selection.newOnly) }]}>New</Text>
      </Pressable>
      {FACET_KEYS.filter((key) => !activeMenusOnly || selection[key] !== null).map((key) => {
        const on = selection[key] !== null;
        const copy = FACET_COPY[key];
        const label = facetChipLabel(key, selection[key], nameOf);
        return (
          <View
            key={key}
            onLayout={(e) => onChipLayout(key, e.nativeEvent.layout.x, e.nativeEvent.layout.width)}
            style={[styles.chip, { backgroundColor: fill(on, false) }]}
          >
            <Pressable
              onPress={() => {
                void hapticSelection();
                onOpenMenu(key);
              }}
              hitSlop={CHIP_HIT_SLOP}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={on ? `${copy.chip} filter: ${label}` : `Filter by ${copy.one}`}
              testID={`discover-filter-${key}`}
              style={({ pressed }) => [
                styles.trigger,
                on && styles.triggerOn,
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Text style={[styles.label, styles.menuLabel, { color: text(on) }]} numberOfLines={1}>
                {label}
              </Text>
              {on ? null : <ChevronDown size={14} color={colors.muted} strokeWidth={2.4} />}
            </Pressable>
            {on ? (
              <Pressable
                onPress={() => {
                  void hapticSelection();
                  onChange({ ...selection, [key]: null });
                }}
                hitSlop={CHIP_HIT_SLOP}
                accessibilityRole="button"
                accessibilityLabel={`Clear ${copy.one} filter`}
                testID={`discover-filter-${key}-clear`}
                style={({ pressed }) => [styles.clear, { opacity: pressed ? 0.6 : 1 }]}
              >
                <X size={14} color={colors.bg} strokeWidth={2.6} />
              </Pressable>
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 0,
  },
  row: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: ROW_PADDING,
    // Room for the chips' hit slop, which a ScrollView would clip.
    paddingVertical: 4,
    marginBottom: 6,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    borderRadius: RADII.pill,
  },
  chipPad: {
    justifyContent: 'center',
    paddingHorizontal: 13,
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    paddingLeft: 13,
    paddingRight: 10,
  },
  triggerOn: {
    paddingRight: 4,
  },
  clear: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    marginLeft: -4,
  },
  label: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  menuLabel: {
    maxWidth: 180,
  },
});
