/**
 * HomeKindChips — the Datebook kind filter on Home: a sideways-scrolling
 * row of pills (All, Concerts, Comedy, Theatre, Festivals).
 *
 * Replaces the Filter icon and its anchored menu; the same five choices,
 * one tap instead of two. Unselected kind pills sit on their `kindTint`
 * with `kindInk` text; the selected pill (All by default) is `ink` with
 * `bg` text. Each is a 36pt pill with 4pt of vertical hitSlop, a 44pt
 * target. `testID`s keep the menu's `home-kind-option-<value>` names.
 */

import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { useTheme, type Kind } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import type { KindFilterValue } from '../KindFilterMenu';

const OPTIONS: readonly { value: KindFilterValue; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'concert', label: 'Concerts' },
  { value: 'comedy', label: 'Comedy' },
  { value: 'theatre', label: 'Theatre' },
  { value: 'festival', label: 'Festivals' },
];

export interface HomeKindChipsProps {
  value: KindFilterValue;
  onChange: (value: KindFilterValue) => void;
  /** Extra space after the last chip, so the row can bleed to the screen edge. */
  trailingInset?: number;
}

export function HomeKindChips({
  value,
  onChange,
  trailingInset = 0,
}: HomeKindChipsProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      testID="home-kind-chips"
      style={trailingInset ? { marginRight: -trailingInset } : undefined}
      contentContainerStyle={[styles.row, { paddingRight: trailingInset }]}
    >
      {OPTIONS.map(({ value: v, label }) => {
        const selected = v === value;
        const kind = v === 'all' ? null : (v as Kind);
        const bg = selected ? colors.ink : kind ? tokens.kindTint(kind) : colors.surfaceRaised;
        const fg = selected ? colors.bg : kind ? tokens.kindInk(kind) : colors.ink;
        return (
          <Pressable
            key={v}
            testID={`home-kind-option-${v}`}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={v === 'all' ? 'All shows' : label}
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => {
              if (selected) return;
              void hapticSelection();
              onChange(v);
            }}
            style={({ pressed }) => [
              styles.pill,
              { backgroundColor: bg },
              pressed && !selected && styles.pressed,
            ]}
          >
            <Text style={[styles.label, { color: fg }]} numberOfLines={1}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 4,
  },
  pill: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.75,
  },
  label: {
    fontFamily: 'Geist Sans 600',
    fontSize: 14,
    lineHeight: 18,
  },
});
