/**
 * MediaGrid — three-column grid of `MediaTile`s for ShowDetail's photos
 * section (M4).
 *
 * The grid wraps its own loading + empty states so callers don't have to
 * branch. When there are zero ready assets but the user can upload (the
 * show has started or is past), an inline "Add photos" CTA replaces the
 * empty state.
 *
 * Layout: three tiles across on a phone, four on iPad, with a 6pt gap.
 * The grid measures its own width (onLayout), so it fits the centred
 * iPad column and the Shows split-view pane as well as a full-width
 * phone screen.
 */

import React, { useState } from 'react';
import { Dimensions, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Image as ImageIcon, Plus } from 'lucide-react-native';
import { useRouter } from 'expo-router';

import { MediaTile } from './MediaTile';
import { EmptyState } from './EmptyState';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { summarizeShowCapacity } from '@/lib/media';
import { MEDIA_GRID_GAP, mediaGridColumns, mediaTileSize } from '@/lib/show-detail-layout';

export interface MediaGridItem {
  id: string;
  thumbnailUri: string;
  caption: string | null;
  tagCount: number;
}

export interface MediaGridProps {
  items: MediaGridItem[];
  showId: string;
  /** Whether the user can upload to this show (server allows uploads from
   *  the moment the show starts). */
  canUpload?: boolean;
  loading?: boolean;
  /** Override navigation for the lightbox tap. Defaults to `/media/[id]`. */
  onItemPress?: (item: MediaGridItem) => void;
  /** Override long-press tag flow. Defaults to `/show/[id]/tag/[mediaId]`. */
  onItemLongPress?: (item: MediaGridItem) => void;
  /** Override "Add photos" tap. Defaults to `/show/[id]/upload`. */
  onAddPress?: () => void;
}

const GUTTER = MEDIA_GRID_GAP;
const SCREEN_PADDING = 16; // first-frame guess: the screen's horizontal padding

function initialWidth(): number {
  return Dimensions.get('window').width - SCREEN_PADDING * 2;
}

export function MediaGrid({
  items,
  showId,
  canUpload = true,
  loading = false,
  onItemPress,
  onItemLongPress,
  onAddPress,
}: MediaGridProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();

  const [width, setWidth] = useState(initialWidth);
  const columns = mediaGridColumns(width);
  const tileSize = mediaTileSize(width, columns);
  const onLayout = (e: LayoutChangeEvent) => {
    const next = Math.floor(e.nativeEvent.layout.width);
    if (next > 0) setWidth((prev) => (prev === next ? prev : next));
  };

  // Gate the "Add photos" / "Add more" CTAs against the per-show
  // count caps. Only queried when `canUpload` is true so non-past
  // shows don't fire a wasted lookup. `keepPreviousData` keeps the
  // CTA stable while a refetch is in flight after delete / upload.
  const quota = trpc.media.getQuota.useQuery(
    { showId },
    { enabled: canUpload && Boolean(showId), staleTime: 5_000 },
  );
  const capacity = summarizeShowCapacity(quota.data);
  const atCap = canUpload && capacity.atCap;
  // Per-cap explanatory text when EITHER count is exhausted (used for
  // a "Photos full · 30/30" subtitle even when videos still have
  // room — the picker UX clarifies which medium is gated).
  const capDetail = (() => {
    if (!quota.data) return null;
    const photoFull = capacity.photosRemaining === 0;
    const videoFull = capacity.videosRemaining === 0;
    if (photoFull && videoFull) {
      return `${capacity.photoUsed}/${capacity.photoLimit} photos · ${capacity.videoUsed}/${capacity.videoLimit} videos`;
    }
    if (photoFull) {
      return `${capacity.photoUsed}/${capacity.photoLimit} photos`;
    }
    if (videoFull) {
      return `${capacity.videoUsed}/${capacity.videoLimit} videos`;
    }
    return null;
  })();

  if (loading && items.length === 0) {
    return (
      <View onLayout={onLayout} style={[styles.placeholderCard, { backgroundColor: colors.surface }]}>
        <View style={styles.skeletonRow}>
          {[0, 1, 2].map((i) => (
            <View
              key={i}
              style={[
                styles.skeletonTile,
                {
                  width: tileSize,
                  height: tileSize,
                  backgroundColor: colors.surfaceRaised,
                },
              ]}
            />
          ))}
        </View>
      </View>
    );
  }

  if (items.length === 0) {
    // Note: with items.length===0, atCap would mean the quota's
    // showPhotos hit the cap without any READY rows — i.e. a pile of
    // `pending` zombie rows is holding the slot. Treat that the same
    // as the items>0 path so the user gets a clear reason instead of
    // a CTA that disappears mysteriously.
    const ctaLabel = atCap ? 'Photo limit reached' : 'Add photos';
    return (
      <View onLayout={onLayout} style={[styles.placeholderCard, { backgroundColor: colors.surface }]}>
        <EmptyState
          icon={<ImageIcon size={32} color={colors.faint} strokeWidth={1.5} />}
          title={canUpload ? 'No photos yet' : 'Photos open at showtime'}
          subtitle={
            canUpload
              ? atCap && capDetail
                ? `This show is at the per-show limit — ${capDetail}. Remove media to make room.`
                : 'Add up to 12 photos or videos from your night out.'
              : 'You can add photos and videos once the show starts.'
          }
          cta={
            canUpload && !atCap
              ? {
                  label: ctaLabel,
                  onPress: () => {
                    if (onAddPress) onAddPress();
                    else router.push(`/show/${showId}/upload`);
                  },
                }
              : undefined
          }
        />
      </View>
    );
  }

  return (
    <View onLayout={onLayout}>
      <View style={styles.grid}>
        {items.map((item, index) => (
          <View
            key={item.id}
            style={{
              width: tileSize,
              height: tileSize,
              marginRight: (index + 1) % columns === 0 ? 0 : GUTTER,
              marginBottom: GUTTER,
            }}
          >
            <MediaTile
              uri={item.thumbnailUri}
              caption={item.caption}
              tagCount={item.tagCount}
              size={tileSize}
              onPress={() => {
                if (onItemPress) onItemPress(item);
                // The lightbox needs the showId to fetch sibling media
                // via `media.listForShow`. Without it the query stays
                // disabled and the screen renders "Media not found"
                // even when the asset exists. Always include the
                // showId since MediaGrid already has it as a prop.
                else router.push(`/media/${item.id}?showId=${encodeURIComponent(showId)}`);
              }}
              onLongPress={() => {
                if (onItemLongPress) onItemLongPress(item);
                else router.push(`/show/${showId}/tag/${item.id}`);
              }}
            />
          </View>
        ))}
      </View>

      {canUpload ? (
        atCap ? (
          // At per-show cap → render an inert "limit reached" row in
          // place of the add CTA. Visually disabled, no press handler,
          // labels which cap is full so the user knows what to clear.
          <View
            accessibilityRole="text"
            accessibilityLabel={`Photo limit reached. ${capDetail ?? ''}`}
            style={[
              styles.addRow,
              styles.addRowDisabled,
              { backgroundColor: colors.surface },
            ]}
          >
            <Text style={[styles.addRowText, { color: colors.faint }]}>
              Photo limit reached
              {capDetail ? ` · ${capDetail}` : ''}
            </Text>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add more photos"
            onPress={() => {
              if (onAddPress) onAddPress();
              else router.push(`/show/${showId}/upload`);
            }}
            style={({ pressed }) => [
              styles.addRow,
              { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
            ]}
          >
            <Plus size={18} color={colors.ink} strokeWidth={2.2} />
            <Text style={[styles.addRowText, { color: colors.ink }]}>Add more</Text>
          </Pressable>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  placeholderCard: {
    borderRadius: RADII.lg,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: -GUTTER,
  },
  skeletonRow: {
    flexDirection: 'row',
    gap: GUTTER,
    padding: 12,
  },
  skeletonTile: {
    borderRadius: RADII.md,
    opacity: 0.6,
  },
  addRow: {
    marginTop: 12,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
    borderRadius: RADII.pill,
  },
  addRowText: {
    fontFamily: 'Geist Sans 700',
    fontSize: 14,
  },
  addRowDisabled: {
    // Distinguishable-but-quiet treatment for the at-cap state. We
    // don't use `opacity: 0.5` because the explanatory text (`Photo
    // limit reached · 30/30 photos`) should still be readable.
  },
});
