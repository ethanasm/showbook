/**
 * Venue detail route. The body lives in `components/catalog/VenueDetailView`
 * so the tablet Venues split view can render the same page in its detail
 * pane.
 */

import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { VenueDetailView } from '../../components/catalog/VenueDetailView';

export default function VenueDetailScreen(): React.JSX.Element {
  const params = useLocalSearchParams<{ id: string }>();
  const venueId = typeof params.id === 'string' ? params.id : '';
  return <VenueDetailView venueId={venueId} />;
}
