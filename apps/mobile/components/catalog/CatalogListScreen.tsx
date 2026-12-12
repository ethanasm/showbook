/**
 * CatalogListScreen — the frame shared by the Venues and Artists lists.
 *
 * Per width class (plan §3.2): phone is one list; medium centres a 720pt
 * column with the cards two up; tablet is a list / detail split, the list
 * in a sidebar and the selected item's detail page beside it (the first
 * row is selected until the user picks another). The owning screen
 * supplies the data, the row and the detail page.
 */

import React from 'react';
import { FlatList, StyleSheet, Text, View, type RefreshControlProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/lib/theme';
import { LIST_ROW_GAP, TYPE_RAMP } from '@/lib/theme-utils';
import { contentMaxWidth, useLayout } from '@/lib/responsive';
import { catalogListColumns, catalogUsesSplit } from '@/lib/catalog-display';
import { SearchBar } from '../SearchBar';
import { RowSkeleton } from '../skeletons';
import { CatalogListHeader } from './CatalogParts';
import { CatalogSplit } from './CatalogLayout';

export interface CatalogListScreenProps<T> {
  title: string;
  blurb: string;
  onBack: () => void;
  /** Whole list (for the empty state) and the filtered rows. */
  total: number;
  rows: readonly T[];
  keyOf: (row: T) => string;
  renderRow: (row: T, opts: { selected?: boolean; onPress: () => void }) => React.ReactElement;
  /** Phone and medium: push the detail route. */
  onOpen: (row: T) => void;
  /** Tablet: the detail page for the selected id, rendered embedded. */
  renderDetail: (id: string) => React.ReactNode;
  query: string;
  onQueryChange: (q: string) => void;
  filterLabel: string;
  noMatchText: string;
  loading: boolean;
  /** Full-screen replacement for the list: error or empty state. */
  replacement: React.ReactNode | null;
  refreshControl: React.ReactElement<RefreshControlProps>;
  testIDPrefix: 'venues' | 'artists';
}

const GAP = LIST_ROW_GAP;

export function CatalogListScreen<T>(props: CatalogListScreenProps<T>): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const { breakpoint } = useLayout();
  const split = catalogUsesSplit(breakpoint);
  const columns = catalogListColumns(breakpoint);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const { rows, keyOf } = props;
  // Tablet: keep a selection that is still in the filtered rows, else the first row.
  const effectiveId =
    selectedId && rows.some((r) => keyOf(r) === selectedId)
      ? selectedId
      : rows[0]
        ? keyOf(rows[0])
        : null;

  const header = (
    <View style={styles.headerPad}>
      <CatalogListHeader title={props.title} blurb={props.blurb} onBack={props.onBack} />
      {props.total > 0 && !props.replacement ? (
        <SearchBar
          tone="filled"
          value={props.query}
          onChangeText={props.onQueryChange}
          placeholder={props.filterLabel}
          accessibilityLabel={props.filterLabel}
          testID={`${props.testIDPrefix}-filter`}
          style={styles.search}
        />
      ) : null}
    </View>
  );

  const body = props.loading ? (
    <View style={[styles.pad, { gap: GAP }]}>
      {Array.from({ length: 6 }).map((_, i) => (
        <RowSkeleton key={i} />
      ))}
    </View>
  ) : props.replacement ? (
    <View style={[styles.pad, styles.replacement]}>{props.replacement}</View>
  ) : (
    <FlatList
      key={`cols-${split ? 1 : columns}`}
      data={rows}
      numColumns={split ? 1 : columns}
      keyExtractor={keyOf}
      contentContainerStyle={[
        !split && columns > 1 ? styles.padGrid : styles.pad,
        { gap: GAP, paddingBottom: insets.bottom + 48 },
      ]}
      refreshControl={props.refreshControl}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      initialNumToRender={14}
      maxToRenderPerBatch={10}
      windowSize={11}
      renderItem={({ item }) => {
        const id = keyOf(item);
        const row = props.renderRow(item, {
          selected: split ? id === effectiveId : undefined,
          onPress: () => (split ? setSelectedId(id) : props.onOpen(item)),
        });
        return !split && columns > 1 ? <View style={styles.cell}>{row}</View> : row;
      }}
      ListEmptyComponent={
        <Text style={[styles.noMatch, { color: colors.muted }]}>{props.noMatchText}</Text>
      }
    />
  );

  const list = (
    <View style={{ flex: 1 }}>
      {header}
      {body}
    </View>
  );

  if (split) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
        <CatalogSplit
          testID={`${props.testIDPrefix}-split`}
          list={list}
          detail={effectiveId ? props.renderDetail(effectiveId) : null}
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View
        style={{
          flex: 1,
          width: '100%',
          alignSelf: 'center',
          maxWidth: contentMaxWidth(breakpoint, 'list'),
        }}
      >
        {list}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerPad: {
    paddingHorizontal: 16,
  },
  search: {
    marginHorizontal: 0,
    marginBottom: 12,
  },
  pad: {
    paddingHorizontal: 16,
  },
  replacement: {
    flex: 1,
    paddingTop: 12,
    paddingBottom: 32,
  },
  // Two-up grid: half-width cells with 4pt side padding make the 8pt
  // gutter, so a lone last card stays half width.
  padGrid: {
    paddingHorizontal: 12,
  },
  cell: {
    flexGrow: 1,
    flexBasis: 0,
    maxWidth: '50%',
    minWidth: 0,
    paddingHorizontal: GAP / 2,
  },
  noMatch: {
    ...TYPE_RAMP.bodySmall,
    paddingTop: 12,
  },
});
