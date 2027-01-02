/** The private calendar feed. With `showId` it says what that show does to it. */

import React from 'react';
import { Share, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '@showbook/api';
import { CalendarCheck, CalendarDays, CalendarPlus, Copy, Lock } from '@/lib/icons';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { useNetwork } from '@/lib/network';
import { trpc } from '@/lib/trpc';
import { EmptyState } from '../EmptyState';
import { OfflineEmptyState } from '../OfflineEmptyState';
import { Sheet } from '../Sheet';
import { Card, CardButton, CardError, CardText, CardTitle, Note, SmallPage, TextAction, useOpenUrl } from './parts';

type Calendar = NonNullable<inferRouterOutputs<AppRouter>['schedule']['calendar']>;

export function PrivateCalendar({ showId }: { showId?: string }): React.JSX.Element {
  const { online } = useNetwork();
  const query = trpc.schedule.calendar.useQuery({ showId }, { enabled: online });
  return (
    <SmallPage title="Private calendar" back={showId ? `/show/${showId}` : '/me'}>
      {query.data ? (
        <CalendarCard calendar={query.data} />
      ) : !online ? (
        <OfflineEmptyState />
      ) : query.data === null ? (
        <EmptyState title="Not available yet" />
      ) : query.isError ? (
        <EmptyState
          title="Couldn't load your calendar"
          subtitle={toUserMessage(query.error, 'Try again in a moment.')}
          cta={{ label: 'Try again', onPress: () => void query.refetch() }}
        />
      ) : null}
    </SmallPage>
  );
}

function CalendarCard({ calendar }: { calendar: Calendar }): React.JSX.Element {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { showToast } = useFeedback();
  const [revoking, setRevoking] = React.useState(false);
  const open = useOpenUrl((text) => showToast({ kind: 'error', text }));
  const problem = (err: unknown) => toUserMessage(err, "Couldn't save that. Try again.");
  const subscribe = trpc.schedule.subscribe.useMutation({
    onSuccess: async ({ url }) => {
      await utils.schedule.invalidate();
      open(url.replace(/^https?:/, 'webcal:'), 'No calendar app opened. Copy the private link into yours.');
    },
    onError: (err) => showToast({ kind: 'error', text: problem(err) }),
  });
  const revoke = trpc.schedule.revoke.useMutation({
    onSuccess: async () => {
      await utils.schedule.invalidate();
      setRevoking(false);
      showToast({ kind: 'success', text: 'Calendar link revoked' });
    },
  });

  const { tier, url, show } = calendar;
  const live = tier !== 'none' && url !== null;
  return (
    <>
      <Card testID="private-calendar">
        {show ? (
          <View style={styles.head}>
            <CardTitle>{show.title}</CardTitle>
            <CardText small>{show.line}</CardText>
          </View>
        ) : null}
        {show?.conflict ? (
          <>
            <Note icon={CalendarDays} title={show.conflict.title}>
              {show.conflict.detail}
            </Note>
            <TextAction label="Check other show" link onPress={() => router.push(`/show/${show.conflict!.showId}`)} />
          </>
        ) : null}
        {live ? (
          <Note icon={CalendarCheck} title="Feed updated" ok>
            Showbook published the latest change. Your calendar app sets its refresh schedule.
          </Note>
        ) : null}
        <CardText>
          {tier === 'pass'
            ? 'Only this show is included.'
            : tier === 'pro'
              ? 'Your ticketed shows appear in one private feed.'
              : 'Calendar sync needs Pro or a Show Pass.'}
        </CardText>
        <CardText small>
          Showbook checks other tickets in your logbook for conflicts. It never reads your device calendar.
        </CardText>
        {tier === 'none' ? <TextAction label="See options" link onPress={() => router.push('/subscribe')} /> : null}
        {tier !== 'none' && !url ? (
          <CardButton
            label="Subscribe privately"
            icon={CalendarPlus}
            loading={subscribe.isPending}
            onPress={() => subscribe.mutate()}
          />
        ) : null}
        {live ? (
          <CardButton
            label="Copy or share private link"
            variant="secondary"
            icon={Copy}
            onPress={() => void Share.share({ message: url })}
          />
        ) : null}
        {url ? <TextAction icon={Lock} label="Revoke link" onPress={() => { revoke.reset(); setRevoking(true); }} /> : null}
      </Card>
      <CardText small>Anyone with your private link can read the feed. Keep it to yourself.</CardText>
      <Sheet open={revoking} onClose={() => setRevoking(false)} fit estimatedContentHeight={230} bodyStyle={styles.sheet}>
        <CardTitle>Revoke calendar link?</CardTitle>
        <CardText>The old address will stop receiving updates. Existing copies may stay in calendar apps.</CardText>
        {revoke.isError ? <CardError>{problem(revoke.error)}</CardError> : null}
        <CardButton label="Revoke link" variant="secondary" danger loading={revoke.isPending} onPress={() => revoke.mutate()} />
        <CardButton label="Keep link" variant="secondary" onPress={() => setRevoking(false)} />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  head: { gap: 8 },
  sheet: { paddingHorizontal: 20, paddingBottom: 20, gap: 14 },
});
