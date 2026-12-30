/**
 * ArtistCard — list row for a performer (Artists list).
 *
 * Datebook: a 44pt round avatar (the artist photo, or initials on the
 * kind tint), the name, and "3 shows, last Apr 2, 2022, Following". See
 * `catalog/CatalogRow` for the row frame.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { artistRowSubtitle, initials } from '@/lib/catalog-display';
import { RemoteImage } from './design-system/RemoteImage';
import { CatalogRow } from './catalog/CatalogRow';

export interface ArtistCardArtist {
  id: string;
  name: string;
  imageUrl?: string | null;
  showCount?: number | null;
  lastSeen?: string | null;
  nextShow?: string | null;
  isFollowed?: boolean | null;
}

export interface ArtistCardProps {
  artist: ArtistCardArtist;
  onPress?: () => void;
  /** Tablet split view: the row is the one shown in the detail pane. */
  selected?: boolean;
  testID?: string;
}

const AVATAR = 44;

export function ArtistCard({ artist, onPress, selected, testID }: ArtistCardProps): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    <CatalogRow
      testID={testID}
      onPress={onPress}
      selected={selected}
      title={artist.name}
      subtitle={artistRowSubtitle(artist)}
      leading={
        <View style={styles.avatarSlot}>
          {artist.imageUrl ? (
            <RemoteImage
              uri={artist.imageUrl}
              name={artist.name}
              kind="concert"
              size="custom"
              width={AVATAR}
              height={AVATAR}
              style={styles.avatar}
            />
          ) : (
            <View style={[styles.avatar, { backgroundColor: tokens.kindTint('concert') }]}>
              <Text style={[styles.initials, { color: tokens.kindInk('concert') }]}>
                {initials(artist.name)}
              </Text>
            </View>
          )}
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  avatarSlot: {
    paddingLeft: 2,
  },
  avatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: RADII.pill,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
});
