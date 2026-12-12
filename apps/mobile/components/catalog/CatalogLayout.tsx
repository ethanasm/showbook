/**
 * Layout pieces for the catalog screens: a measured-width hook, the
 * tablet list / detail split for Venues and Artists, and a photo grid
 * that sizes its tiles from the width it is given (MediaGrid sizes from
 * the window, which overflows a capped column or a side column).
 */

import React from 'react';
import { StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useRouter } from 'expo-router';
import { Image as ImageIcon } from 'lucide-react-native';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { gridColumns, splitSidebarWidth } from '@/lib/responsive';
import { MediaTile } from '../MediaTile';
import { EmptyState } from '../EmptyState';

/** Width of a view, from onLayout. Starts at `initial` until measured. */
export function useMeasuredWidth(initial: number): [number, (e: LayoutChangeEvent) => void] {
  const [width, setWidth] = React.useState(initial);
  const onLayout = React.useCallback((e: LayoutChangeEvent) => {
    const next = Math.round(e.nativeEvent.layout.width);
    setWidth((prev) => (prev === next ? prev : next));
  }, []);
  return [width, onLayout];
}

/**
 * Tablet Venues / Artists: the list in a sidebar (the Shows split-view
 * width, 320 to 380pt) and the selected item's detail beside it.
 */
export function CatalogSplit({
  list,
  detail,
  testID,
}: {
  list: React.ReactNode;
  detail: React.ReactNode;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { width } = useWindowDimensions();
  return (
    <View style={styles.split} testID={testID}>
      <View
        style={[
          styles.sidebar,
          {
            width: splitSidebarWidth(width),
            borderRightColor: tokens.colors.rule,
          },
        ]}
      >
        {list}
      </View>
      <View style={styles.detail}>{detail}</View>
    </View>
  );
}

export interface CatalogPhoto {
  id: string;
  showId: string;
  thumbnailUri: string;
  caption: string | null;
  tagCount: number;
}

const PHOTO_GAP = 8;
const PHOTO_MIN_TILE = 100;

/**
 * Photos from the user's shows at a venue or with an artist. Tap opens the
 * lightbox, long-press the tag screen, as on the show page.
 */
export function CatalogPhotoGrid({
  items,
  loading,
  emptyTitle,
  emptySubtitle,
}: {
  items: CatalogPhoto[];
  loading: boolean;
  emptyTitle: string;
  emptySubtitle: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const [width, onLayout] = useMeasuredWidth(0);
  const columns = Math.min(4, gridColumns(width, PHOTO_MIN_TILE, PHOTO_GAP));
  const tile = width > 0 ? Math.floor((width - PHOTO_GAP * (columns - 1)) / columns) : 0;

  if (items.length === 0) {
    return (
      <View onLayout={onLayout} style={[styles.emptyCard, { backgroundColor: colors.surface }]}>
        <EmptyState
          icon={<ImageIcon size={32} color={colors.faint} strokeWidth={1.5} />}
          title={loading ? 'Loading…' : emptyTitle}
          subtitle={emptySubtitle}
        />
      </View>
    );
  }

  return (
    <View onLayout={onLayout} style={styles.grid}>
      {tile > 0
        ? items.map((m) => (
            <MediaTile
              key={m.id}
              uri={m.thumbnailUri}
              caption={m.caption}
              tagCount={m.tagCount}
              size={tile}
              onPress={() => router.push(`/media/${m.id}?showId=${encodeURIComponent(m.showId)}`)}
              onLongPress={() => router.push(`/show/${m.showId}/tag/${m.id}`)}
            />
          ))
        : null}
    </View>
  );
}

/** Pick the best thumbnail URL from a media row's variant map. */
export function toCatalogPhoto(m: {
  id: string;
  showId: string;
  caption: string | null;
  performerIds?: string[] | null;
  urls?: Record<string, string> | null;
}): CatalogPhoto {
  const urls = m.urls ?? {};
  return {
    id: m.id,
    showId: m.showId,
    caption: m.caption,
    tagCount: m.performerIds?.length ?? 0,
    thumbnailUri: urls.thumb ?? urls.large ?? urls.source ?? Object.values(urls)[0] ?? '',
  };
}

const styles = StyleSheet.create({
  split: {
    flex: 1,
    flexDirection: 'row',
  },
  sidebar: {
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  detail: {
    flex: 1,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: PHOTO_GAP,
  },
  emptyCard: {
    borderRadius: RADII.lg,
    paddingVertical: 8,
  },
});
