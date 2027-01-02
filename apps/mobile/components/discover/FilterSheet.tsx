/**
 * FilterSheet — every Discover filter in one sheet: New, the kind of show,
 * then the venues, artists and regions the user follows, each opening its own
 * list inside the same sheet. Picks apply as they are ticked, and the button
 * at the bottom says how many shows they leave. `FiltersButton` opens it.
 *
 * "Follow another" and a row's More both lead to another sheet. They run
 * once this one has gone (`onClosed`), since iOS can't present one modal
 * over another that is still closing.
 */

import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import {
  EMPTY_SELECTION,
  FACET_COPY,
  FACET_KEYS,
  facetChipLabel,
  type DiscoverSelection,
  type FacetKey,
} from '@showbook/shared';
import { Check, ChevronLeft, ChevronRight, Plus, SlidersHorizontal, X } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import { KIND_FILTER_OPTIONS, type KindFilterValue } from '../KindFilterMenu';
import { Sheet } from '../Sheet';
import { FacetList, type FacetOption } from './FacetList';

export function FiltersButton({
  count,
  onPress,
}: {
  /** How many filters are in use. */
  count: number;
  onPress: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { width, fontScale } = useWindowDimensions();
  // A narrow phone or very large type leaves no room for the word beside the title.
  const wordFits = width / fontScale >= 300;
  return (
    <Pressable
      onPress={() => {
        void hapticSelection();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? `Filters, ${count} on` : 'Filters'}
      testID="discover-filters"
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
      ]}
    >
      <SlidersHorizontal size={18} color={colors.ink} strokeWidth={2} />
      {wordFits ? (
        <Text style={[styles.buttonLabel, { color: colors.ink }]} maxFontSizeMultiplier={1.4}>
          Filters
        </Text>
      ) : null}
      {count > 0 ? (
        <View style={[styles.badge, { backgroundColor: colors.accent }]}>
          <Text style={[styles.badgeLabel, { color: colors.accentText }]} maxFontSizeMultiplier={1.4}>
            {count}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export interface FilterSheetProps {
  open: boolean;
  onClose: () => void;
  selection: DiscoverSelection;
  onChange: (next: DiscoverSelection) => void;
  kind: KindFilterValue;
  onKindChange: (next: KindFilterValue) => void;
  menus: Record<FacetKey, { any: number; options: readonly FacetOption[] }>;
  /** Shows left with every filter applied. */
  resultCount: number;
  onFollow: (facet: FacetKey) => void;
  onActions: (facet: FacetKey, option: FacetOption) => void;
}

export function FilterSheet({
  open,
  onClose,
  selection,
  onChange,
  kind,
  onKindChange,
  menus,
  resultCount,
  onFollow,
  onActions,
}: FilterSheetProps): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const [facet, setFacet] = React.useState<FacetKey | null>(null);
  const next = React.useRef<(() => void) | null>(null);
  const leaveTo = (action: () => void): void => {
    next.current = action;
    onClose();
  };
  const copy = facet && FACET_COPY[facet];
  const anyOn = kind !== 'all' || selection.newOnly || FACET_KEYS.some((key) => selection[key] !== null);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      onClosed={() => {
        setFacet(null);
        const action = next.current;
        next.current = null;
        action?.();
      }}
      snapPoints={['78%']}
    >
      <View style={styles.body} testID={facet ? `discover-menu-${facet}` : 'discover-filters-panel'}>
        <View style={styles.head}>
          {facet ? (
            <Pressable
              onPress={() => {
                void hapticSelection();
                setFacet(null);
              }}
              accessibilityRole="button"
              accessibilityLabel="Back to all filters"
              testID="discover-menu-back"
              style={styles.back}
            >
              <ChevronLeft size={22} color={colors.ink} strokeWidth={2} />
            </Pressable>
          ) : null}
          <Text style={[styles.title, { color: colors.ink }]} accessibilityRole="header">
            {copy ? copy.chip : 'Filters'}
          </Text>
          {(facet ? selection[facet] !== null : anyOn) ? (
            <Pressable
              onPress={() => {
                void hapticSelection();
                if (facet) {
                  onChange({ ...selection, [facet]: null });
                } else {
                  onChange(EMPTY_SELECTION);
                  onKindChange('all');
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={copy ? `Clear ${copy.one} filter` : 'Clear all filters'}
              testID={facet ? `discover-menu-${facet}-clear` : 'discover-filter-all'}
              style={styles.clear}
            >
              <Text style={[styles.clearLabel, { color: colors.accentStrong }]}>
                {facet ? 'Clear' : 'Clear all'}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {facet && copy ? (
          <>
            <View style={styles.list}>
              <FacetList
                facet={facet}
                value={selection[facet]}
                options={menus[facet].options}
                anyCount={menus[facet].any}
                onChange={(value) => onChange({ ...selection, [facet]: value })}
                onActions={(option) => leaveTo(() => onActions(facet, option))}
              />
            </View>
            <Pressable
              onPress={() => {
                void hapticSelection();
                leaveTo(() => onFollow(facet));
              }}
              accessibilityRole="button"
              testID={`discover-follow-${facet}`}
              style={({ pressed }) => [
                styles.follow,
                pressed && { backgroundColor: colors.surfaceRaised },
              ]}
            >
              <Plus size={18} color={colors.accentStrong} strokeWidth={2.4} />
              <Text style={[styles.followLabel, { color: colors.ink }]}>
                {menus[facet].options.length === 0
                  ? `Follow ${copy.article} ${copy.one}`
                  : `Follow another ${copy.one}`}
              </Text>
            </Pressable>
          </>
        ) : (
          <ScrollView style={styles.list}>
            <Pressable
              onPress={() => {
                void hapticSelection();
                onChange({ ...selection, newOnly: !selection.newOnly });
              }}
              accessibilityRole="checkbox"
              accessibilityLabel="New, from today’s daily digest"
              accessibilityState={{ checked: selection.newOnly }}
              aria-checked={selection.newOnly}
              testID="discover-filter-new"
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceRaised }]}
            >
              <View style={styles.rowText}>
                <Text style={[styles.rowName, { color: colors.ink }]}>New</Text>
                <Text style={[styles.rowDetail, { color: colors.muted }]}>From today’s daily digest</Text>
              </View>
              <View
                style={[
                  styles.tick,
                  selection.newOnly
                    ? { backgroundColor: colors.accent, borderColor: colors.accent }
                    : { borderColor: colors.muted },
                ]}
              >
                {selection.newOnly ? (
                  <Check size={16} color={colors.accentText} strokeWidth={3} />
                ) : null}
              </View>
            </Pressable>

            <View style={[styles.kinds, { borderColor: colors.rule }]}>
              {KIND_FILTER_OPTIONS.map(({ value, label }) => {
                const on = value === kind;
                return (
                  <Pressable
                    key={value}
                    onPress={() => {
                      void hapticSelection();
                      onKindChange(value);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    aria-checked={on}
                    testID={`discover-kind-option-${value}`}
                    style={[styles.kind, { backgroundColor: on ? colors.ink : colors.surfaceRaised }]}
                  >
                    <Text style={[styles.kindLabel, { color: on ? colors.bg : colors.ink }]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>

            {FACET_KEYS.map((key) => {
              const value = selection[key];
              const { chip, one } = FACET_COPY[key];
              const label = facetChipLabel(
                key,
                value,
                (_, id) => menus[key].options.find((option) => option.id === id)?.label,
              );
              return (
                <View key={key} style={[styles.facet, { borderColor: colors.rule }]}>
                  <Pressable
                    onPress={() => {
                      void hapticSelection();
                      setFacet(key);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={value === null ? `Filter by ${one}` : `${chip} filter: ${label}`}
                    testID={`discover-filter-${key}`}
                    style={({ pressed }) => [
                      styles.row,
                      styles.facetRow,
                      pressed && { backgroundColor: colors.surfaceRaised },
                    ]}
                  >
                    <Text style={[styles.rowName, { color: colors.ink }]}>{chip}</Text>
                    <Text style={[styles.facetValue, { color: colors.muted }]} numberOfLines={1}>
                      {value === null ? 'All' : label}
                    </Text>
                    <ChevronRight size={18} color={colors.muted} strokeWidth={2} />
                  </Pressable>
                  {value !== null ? (
                    <Pressable
                      onPress={() => {
                        void hapticSelection();
                        onChange({ ...selection, [key]: null });
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Clear ${one} filter`}
                      testID={`discover-filter-${key}-clear`}
                      style={styles.back}
                    >
                      <X size={18} color={colors.ink} strokeWidth={2} />
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </ScrollView>
        )}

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
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 44,
    paddingHorizontal: 13,
    borderRadius: RADII.md,
  },
  buttonLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
  badge: {
    minWidth: 20,
    alignItems: 'center',
    paddingHorizontal: 6,
    borderRadius: RADII.pill,
  },
  badgeLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 12,
    lineHeight: 20,
  },
  body: {
    flex: 1,
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingLeft: 8,
    paddingBottom: 4,
  },
  back: {
    width: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  clear: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  clearLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  list: {
    flex: 1,
    minHeight: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: RADII.sm,
  },
  rowText: {
    flex: 1,
  },
  rowName: {
    fontFamily: 'Figtree 600',
    fontSize: 16,
    lineHeight: 21,
  },
  rowDetail: {
    ...TYPE_RAMP.bodySmall,
  },
  tick: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADII.xs,
    borderWidth: 2,
  },
  kinds: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  kind: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 15,
    borderRadius: RADII.pill,
  },
  kindLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  facet: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  facetRow: {
    flex: 1,
    minWidth: 0,
  },
  facetValue: {
    ...TYPE_RAMP.bodySmall,
    flex: 1,
    textAlign: 'right',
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
