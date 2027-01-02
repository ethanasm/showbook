import React from 'react';
import { useRouter } from 'expo-router';
import { Smartphone } from '@/lib/icons';
import { useLiveActivity } from '@/lib/live-activity';
import { ShowRowLink } from '../show-page/cards';

/** Opens the Live Activity from its show, while that is on. */
export function LiveActivityRow({ showId }: { showId: string }): React.JSX.Element | null {
  const router = useRouter();
  const { state, plan } = useLiveActivity();
  if (state === 'none' || plan?.showId !== showId) return null;
  return (
    <ShowRowLink
      icon={Smartphone}
      title="Live Activity"
      sub={state === 'on' ? 'iPhone · Preview & privacy' : 'Off · Use Overview'}
      onPress={() => router.push(`/show/${showId}/live`)}
      testID="live-activity-row"
    />
  );
}
