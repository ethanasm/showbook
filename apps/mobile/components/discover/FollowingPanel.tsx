/**
 * FollowingPanel — the tablet Discover side panel listing what the active
 * feed follows (venues, artists or regions). It replaces the chip rail at
 * the `tablet` width class and carries the same controls: the follow / add
 * action, "All", one row per followed entity (tap to filter, tap again to
 * clear), and the entity's action sheet behind long-press and the row's
 * More button. A search field appears once the list is long.
 *
 * testIDs mirror the chip rail's (`discover-add-chip-<tab>`,
 * `discover-group-all`, `discover-group-<id>`) so specs read the same at
 * every width.
 */

import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Plus, Search } from 'lucide-react-native';
import { matchesSearchQuery } from '@showbook/shared';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticImpactMedium, hapticSelection } from '@/lib/haptics';
import type { FilterGroup } from '../FilterChipsRow';
import { MoreButton } from '../design-system/MoreButton';


const MORE_ACTIONS = [{ name: 'longpress', label: 'More actions' }];
export const FOLLOWING_PANEL_WIDTH = 340;
const SEARCH_THRESHOLD = 8;

export interface FollowingPanelProps {
  title: string;
  groups: FilterGroup[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Opens the entity's action sheet (unfollow / rename). */
  onActions: (id: string) => void;
  totalCount: number;
  addLabel: string;
  addAccessibilityLabel: string;
  addTestID: string;
  onAdd: () => void;
  searchPlaceholder: string;
}

export function FollowingPanel({
  title,
  groups,
  selected,
  onSelect,
  onActions,
  totalCount,
  addLabel,
  addAccessibilityLabel,
  addTestID,
  onAdd,
  searchPlaceholder,
}: FollowingPanelProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const [query, setQuery] = React.useState('');
  const visible = React.useMemo(
    () =>
      query.trim() === ''
        ? groups
        : groups.filter((g) => matchesSearchQuery(query, [g.name, g.sublabel])),
    [groups, query],
  );

  return (
    <View
      style={[styles.panel, { backgroundColor: colors.surface }]}
      testID="discover-following-panel"
      accessibilityLabel="Following"
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>
          {title}{' '}
          <Text style={[styles.count, { color: colors.muted }]}>{groups.length}</Text>
        </Text>
        <Pressable
          onPress={() => {
            void hapticSelection();
            onAdd();
          }}
          accessibilityRole="button"
          accessibilityLabel={addAccessibilityLabel}
          testID={addTestID}
          hitSlop={{ top: 4, bottom: 4 }}
          style={({ pressed }) => [
            styles.add,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
          ]}
        >
          <Plus size={16} color={colors.accentStrong} strokeWidth={2.4} />
          <Text style={[styles.addLabel, { color: colors.ink }]}>{addLabel}</Text>
        </Pressable>
      </View>

      {groups.length > SEARCH_THRESHOLD ? (
        <View style={[styles.search, { backgroundColor: colors.surfaceRaised }]}>
          <Search size={16} color={colors.muted} strokeWidth={2} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={searchPlaceholder}
            placeholderTextColor={colors.faint}
            accessibilityLabel={searchPlaceholder}
            testID="discover-following-search"
            style={[styles.searchInput, { color: colors.ink }]}
          />
        </View>
      ) : null}

      <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
        <PanelRow
          name="All"
          count={totalCount}
          selected={selected === null}
          onPress={() => onSelect(null)}
          testID="discover-group-all"
        />
        {visible.map((g) => (
          <PanelRow
            key={g.id}
            name={g.name}
            sublabel={g.sublabel}
            count={g.count}
            selected={selected === g.id}
            onPress={() => onSelect(selected === g.id ? null : g.id)}
            onActions={() => onActions(g.id)}
            testID={`discover-group-${g.id}`}
          />
        ))}
        {visible.length === 0 && query.trim() !== '' ? (
          <Text style={[styles.empty, { color: colors.muted }]}>No matches.</Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

function PanelRow({
  name,
  sublabel,
  count,
  selected,
  onPress,
  onActions,
  testID,
}: {
  name: string;
  sublabel?: string;
  count: number;
  selected: boolean;
  onPress: () => void;
  onActions?: () => void;
  testID: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={() => {
        void hapticSelection();
        onPress();
      }}
      onLongPress={
        onActions
          ? () => {
              void hapticImpactMedium();
              onActions();
            }
          : undefined
      }
      delayLongPress={300}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${name}, ${count} upcoming`}
      // The row hides its More button from VoiceOver; offer the sheet as a
      // row action, as every other row with a More button does.
      accessibilityActions={onActions ? MORE_ACTIONS : undefined}
      onAccessibilityAction={
        onActions
          ? (e) => {
              if (e.nativeEvent.actionName === 'longpress') onActions();
            }
          : undefined
      }
      testID={testID}
      style={({ pressed }) => [
        styles.row,
        selected && { backgroundColor: colors.surfaceHover },
        pressed && !selected && { backgroundColor: colors.surfaceRaised },
      ]}
    >
      <View style={styles.rowText}>
        <Text
          style={[styles.rowName, { color: colors.ink }, selected && styles.rowNameSelected]}
          numberOfLines={1}
        >
          {name}
        </Text>
        {sublabel ? (
          <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={1}>
            {sublabel}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.rowCount, { color: colors.muted }]}>{count}</Text>
      {onActions ? (
        <MoreButton label={name} onPress={onActions} size="compact" />
      ) : (
        <View style={styles.moreGutter} />
      )}
    </Pressable>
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
    fontFamily: 'Geist Sans 500',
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
    fontFamily: 'Geist Sans 600',
    fontSize: 14,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: RADII.sm,
    marginHorizontal: 4,
    marginBottom: 8,
  },
  searchInput: {
    flex: 1,
    ...TYPE_RAMP.bodySmall,
    paddingVertical: 8,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingBottom: 12,
    gap: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingLeft: 10,
    borderRadius: RADII.sm,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowName: {
    fontFamily: 'Geist Sans 500',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 20,
  },
  rowNameSelected: {
    fontFamily: 'Geist Sans 700',
  },
  rowSub: {
    fontFamily: TYPE_RAMP.bodySmall.fontFamily,
    fontSize: 12,
    lineHeight: 16,
  },
  rowCount: {
    ...TYPE_RAMP.bodySmall,
  },
  moreGutter: {
    width: 36,
  },
  empty: {
    ...TYPE_RAMP.bodySmall,
    paddingHorizontal: 10,
    paddingTop: 8,
  },
});
