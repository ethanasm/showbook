/**
 * Artist detail route. The body lives in
 * `components/catalog/ArtistDetailView` so the tablet Artists split view
 * can render the same page in its detail pane.
 */

import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ArtistDetailView } from '../../components/catalog/ArtistDetailView';

export default function ArtistDetailScreen(): React.JSX.Element {
  const params = useLocalSearchParams<{ id: string }>();
  const performerId = typeof params.id === 'string' ? params.id : '';
  return <ArtistDetailView performerId={performerId} />;
}
