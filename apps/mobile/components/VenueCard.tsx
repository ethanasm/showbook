/**
 * VenueCard — list row for a venue (Venues list).
 *
 * Datebook: a 56pt picture (a free venue photo, or the monogram), the
 * name, and "San Francisco, CA, 6 shows, Following" with Following in the
 * positive colour. See `catalog/CatalogRow` for the row frame.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { RADII } from '@/lib/theme-utils';
import { freeVenueImageSource } from '@/lib/images';
import { venueRowSubtitle } from '@/lib/catalog-display';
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
        <RemoteImage
          uri={freeVenueImageSource(venue)?.uri}
          name={venue.name}
          kind="concert"
          size="custom"
          width={PICTURE}
          height={PICTURE}
          style={styles.picture}
        />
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
  },
});
