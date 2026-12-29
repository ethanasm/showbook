/**
 * FacetList — the list inside one Discover filter: a search field, "Any
 * venue I follow", then a tick per followed venue, artist or region with how
 * many shows picking it would leave. The filter sheet (phone, medium) and
 * the Following panel (tablet) both render it.
 *
 * Each followed row also carries its action sheet (unfollow, rename) behind
 * long-press and the More button.
 */

import React from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  FACET_COPY,
  matchesSearchQuery,
  toggleFacetId,
  type Facet,
  type FacetKey,
} from '@showbook/shared';
import { Check } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticImpactMedium, hapticSelection } from '@/lib/haptics';
import { SearchBar } from '../SearchBar';
import { MoreButton } from '../design-system/MoreButton';

const MORE_ACTIONS = [{ name: 'longpress', label: 'More actions' }];

export interface FacetOption {
  id: string;
  label: string;
  /** City or radius, under the name. */
  detail?: string;
  count: number;
}

export interface FacetListProps {
  facet: FacetKey;
  value: Facet;
  options: readonly FacetOption[];
  anyCount: number;
  onChange: (next: Facet) => void;
  /** Opens the entry's action sheet (unfollow / rename). */
  onActions: (option: FacetOption) => void;
}

export function FacetList({
  facet,
  value,
  options,
  anyCount,
  onChange,
  onActions,
}: FacetListProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const [query, setQuery] = React.useState('');
  const copy = FACET_COPY[facet];
  const searching = query.trim() !== '';
  const shown = React.useMemo(
    () => options.filter((o) => matchesSearchQuery(query, [o.label, o.detail])),
    [options, query],
  );
  const placeholder = `Find ${copy.article} ${copy.one} you follow`;

  if (options.length === 0) {
    return (
      <Text style={[styles.none, { color: colors.muted }]}>
        {`You don't follow any ${copy.many} yet.`}
      </Text>
    );
  }

  return (
    <View style={styles.fill}>
      <SearchBar
        value={query}
        onChangeText={setQuery}
        placeholder={placeholder}
        tone="filled"
        testID={`discover-menu-${facet}-search`}
        style={styles.search}
      />
      <FlatList
        data={shown}
        keyExtractor={(option) => option.id}
        keyboardShouldPersistTaps="handled"
        extraData={value}
        initialNumToRender={16}
        style={styles.fill}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          searching ? undefined : (
            <FacetRow
              label={copy.any}
              count={anyCount}
              checked={value === 'any'}
              onPress={() => onChange(value === 'any' ? null : 'any')}
              testID={`discover-option-${facet}-any`}
            />
          )
        }
        renderItem={({ item }) => (
          <FacetRow
            label={item.label}
            detail={item.detail}
            count={item.count}
            checked={Array.isArray(value) && value.includes(item.id)}
            onPress={() => onChange(toggleFacetId(value, item.id))}
            onActions={() => onActions(item)}
            testID={`discover-option-${item.id}`}
          />
        )}
        ListEmptyComponent={
          <Text style={[styles.none, { color: colors.muted }]}>
            {`No ${copy.one} you follow matches “${query.trim()}”.`}
          </Text>
        }
      />
    </View>
  );
}

function FacetRow({
  label,
  detail,
  count,
  checked,
  onPress,
  onActions,
  testID,
}: {
  label: string;
  detail?: string;
  count: number;
  checked: boolean;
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
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={`${label}, ${count === 1 ? '1 show' : `${count} shows`}`}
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
        pressed && { backgroundColor: colors.surfaceRaised },
      ]}
    >
      <View
        style={[
          styles.box,
          checked
            ? { backgroundColor: colors.ink, borderColor: colors.ink }
            : { borderColor: colors.faint },
        ]}
      >
        {checked ? <Check size={14} color={colors.bg} strokeWidth={3} /> : null}
      </View>
      <View style={styles.rowText}>
        <Text style={[styles.rowName, { color: colors.ink }]} numberOfLines={1}>
          {label}
        </Text>
        {detail ? (
          <Text style={[styles.rowDetail, { color: colors.muted }]} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.rowCount, { color: colors.muted }]}>{count}</Text>
      {onActions ? (
        <MoreButton label={label} onPress={onActions} size="compact" />
      ) : (
        <View style={styles.moreGutter} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    minHeight: 0,
  },
  search: {
    marginHorizontal: 6,
    marginTop: 0,
    marginBottom: 8,
  },
  listContent: {
    paddingBottom: 8,
  },
  none: {
    ...TYPE_RAMP.bodySmall,
    paddingHorizontal: 10,
    paddingVertical: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 50,
    paddingLeft: 10,
    borderRadius: RADII.sm,
  },
  box: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowName: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 20,
  },
  rowDetail: {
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
});
