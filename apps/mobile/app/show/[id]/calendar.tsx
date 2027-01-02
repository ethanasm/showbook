import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { PrivateCalendar } from '../../../components/schedule';

export default function Screen(): React.JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PrivateCalendar showId={id} />;
}
