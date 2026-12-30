/**
 * VenueCard — list row for a venue (Venues list).
 *
 * Datebook: a 56pt picture (a free venue photo, or its initials on a kind tint), the
 * name, and "San Francisco, CA, 6 shows, Following" with Following in the
 * positive colour. See `catalog/CatalogRow` for the row frame.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { freeVenueImageSource } from '@/lib/images';
import { initials, venueRowSubtitle } from '@/lib/catalog-display';
import { RemoteImage } from './design-system/RemoteImage';
import { CatalogRow } from './catalog/CatalogRow';
import { formatVenueLocation } from '@showbook/shared';

export interface VenueCardVenue {
  id: string;
  name: string;
  city?: string | null;
  stateRegion?: string | null;
  photoUrl?: string | null;
  googlePlaceId?: string | null;
  showCount?: number | null;
  isFollowed?: boolean | null;
}

export interface VenueCardProps {
  venue: VenueCardVenue;
  onPress?: () => void;
  /** Tablet split view: the row is the one shown in the detail pane. */
  selected?: boolean;
  testID?: string;
}

const PICTURE = 56;

export function VenueCard({ venue, onPress, selected, testID }: VenueCardProps): React.JSX.Element {
  const { tokens } = useTheme();
  const source = freeVenueImageSource(venue);
  const subtitle = venueRowSubtitle({
    location: formatVenueLocation(venue),
    showCount: venue.showCount,
    isFollowed: venue.isFollowed,
  });

  return (
    <CatalogRow
      testID={testID}
      onPress={onPress}
      selected={selected}
      title={venue.name}
      subtitle={subtitle}
      leading={
        source ? (
          <RemoteImage
            uri={source.uri}
            name={venue.name}
            kind="concert"
            size="custom"
            width={PICTURE}
            height={PICTURE}
            style={styles.picture}
          />
        ) : (
          <View style={[styles.picture, { backgroundColor: tokens.kindTint('concert') }]}>
            <Text style={[styles.initials, { color: tokens.kindInk('concert') }]}>
              {initials(venue.name)}
            </Text>
          </View>
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  picture: {
    width: PICTURE,
    height: PICTURE,
    borderRadius: RADII.sm,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
});
