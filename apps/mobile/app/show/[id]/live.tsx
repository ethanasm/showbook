import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { LiveActivityPage } from '../../../components/live-activity';

export default function Screen(): React.JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <LiveActivityPage showId={id} />;
}
