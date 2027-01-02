/** The review of one forwarded ticket (`components/import/TicketReview.tsx`). */

import React from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { closedCopy, IMPORT_WORDS, localIsoDate } from '@showbook/shared';

import { OfflineEmptyState } from '../../../components/OfflineEmptyState';
import { Button } from '../../../components/design-system';
import { TicketFrame, TicketGone, TicketReviewPage, type TicketAnswers } from '../../../components/import/TicketReview';
import { FORWARDING_ROUTE } from '@/lib/email-forwarding';
import { Mail } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { trpc } from '@/lib/trpc';

export default function ForwardedTicketScreen(): React.JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const network = useNetwork();
  const utils = trpc.useUtils();
  const [answers, setAnswers] = React.useState<TicketAnswers>({ edits: {} });

  const query = trpc.emailForwarding.review.useQuery(
    { id, ...answers },
    // The ticket stays on screen while the answer to a change is fetched.
    { placeholderData: (before) => before, retry: false, enabled: network.online },
  );
  const review = query.data?.open ? query.data : null;

  const refresh = () => Promise.all([utils.emailForwarding.invalidate(), utils.shows.invalidate()]);
  const leave = () => (router.canGoBack() ? router.back() : router.replace(FORWARDING_ROUTE));
  const save = trpc.emailForwarding.importTickets.useMutation({
    onSuccess: (result) => {
      void refresh();
      const showId = result.showIds[id];
      if (showId) router.replace(`/show/${showId}`);
    },
    // No answer doesn't mean it wasn't saved: look again.
    onError: () => void refresh(),
  });
  const dismiss = trpc.emailForwarding.dismiss.useMutation({
    onSuccess: () => {
      void refresh();
      const show = review?.shows[0];
      if (show) router.replace(`/show/${show.id}`);
      else leave();
    },
    onError: () => void refresh(),
  });

  if (!review) {
    if (!network.online) {
      return (
        <TicketFrame title={IMPORT_WORDS.review} intro="" onBack={leave}>
          <OfflineEmptyState
            title="Ticket review needs a connection"
            subtitle="The ticket is still waiting. It loads when you are back online."
          />
        </TicketFrame>
      );
    }
    if (query.isPending) return <TicketFrame title={IMPORT_WORDS.review} intro="Opening your ticket…" onBack={leave} />;
    const showId = query.data && !query.data.open ? query.data.showId : null;
    const closed = closedCopy(query.data?.open === false ? query.data.status : undefined);
    const broken = query.error !== null && query.error.data?.code !== 'NOT_FOUND';
    return (
      <TicketGone
        title={broken ? 'We couldn’t open this ticket' : closed.title}
        intro={broken ? 'It is still waiting, and your shows are unchanged.' : closed.intro}
        onBack={leave}
      >
        <Button label="Ticket emails" variant="secondary" onPress={() => router.replace(FORWARDING_ROUTE)} />
        {showId ? (
          <Button label="View show" onPress={() => router.replace(`/show/${showId}`)} style={{ flexGrow: 1 }} />
        ) : broken ? (
          <Button label="Try again" onPress={() => void query.refetch()} style={{ flexGrow: 1 }} />
        ) : null}
      </TicketGone>
    );
  }

  return (
    <TicketReviewPage
      review={review}
      answers={answers}
      onAnswers={setAnswers}
      intake={{
        source: 'email',
        from: {
          Icon: Mail,
          title: IMPORT_WORDS.source,
          text: `Received ${new Date(review.receivedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`,
        },
        offline: 'You’re offline. The ticket is still waiting.',
        movable: true,
        stale: query.isPlaceholderData,
        saving: save.isPending,
        skipping: dismiss.isPending,
        problem:
          save.error || dismiss.error
            ? IMPORT_WORDS.unsure
            : save.data?.missing
              ? 'This ticket was added or dismissed somewhere else.'
              : save.data?.changed
                ? IMPORT_WORDS.changed
                : save.data?.failed
                  ? IMPORT_WORDS.failed
                  : null,
        lookAgain: () => void utils.emailForwarding.review.invalidate(),
        onChange: save.reset,
        // The server saves this only if it is still what the page shows.
        onSave: () =>
          save.mutate({
            ids: [id],
            edits: { [id]: answers.edits },
            ...(answers.choice && { choices: { [id]: answers.choice } }),
            reviewed: { [id]: review.seen },
            clientToday: localIsoDate(),
          }),
        onSkip: () => dismiss.mutate({ ids: [id] }),
        onLeave: leave,
      }}
    />
  );
}
