import React from 'react';
import { useRouter } from 'expo-router';
import { CalendarDays } from '@/lib/icons';
import { trpc } from '@/lib/trpc';
import { ShowRowLink } from '../show-page/cards';
import { TileRow } from './parts';
import { useShowSchedule } from './useShowSchedule';

/** Opens the private calendar from a show. */
export function PrivateCalendarRow({ showId, ruled }: { showId: string; ruled?: boolean }): React.JSX.Element | null {
  const router = useRouter();
  const calendar = useShowSchedule(showId)?.calendar;
  if (!calendar) return null;
  return (
    <ShowRowLink
      ruled={ruled}
      icon={CalendarDays}
      title="Private calendar"
      sub={calendar.label}
      onPress={() => router.push(`/show/${showId}/calendar`)}
      testID="private-calendar-row"
    />
  );
}

/** Opens it from the Shows calendar, where it is about every show. */
export function PrivateCalendarEntry(): React.JSX.Element | null {
  const router = useRouter();
  const calendar = trpc.schedule.calendar.useQuery({}).data;
  if (!calendar) return null;
  return (
    <TileRow
      icon={CalendarDays}
      label="Private calendar"
      detail={calendar.url ? 'Feed updated · Check sync' : 'See your shows in your own calendar app'}
      onPress={() => router.push('/integrations/calendar')}
      testID="private-calendar-entry"
    />
  );
}
