/**
 * A ticket shared from Apple Wallet, reviewed like a forwarded one
 * (`components/import/TicketReview.tsx`). The pass was read on the phone
 * (`lib/wallet/`), and nothing is saved until the button is pressed, so leaving
 * the page drops it. The Add form, filled in from the pass, is the other way to
 * save it, and the only one without a connection.
 */

import React from 'react';
import * as Crypto from 'expo-crypto';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { closedCopy, IMPORT_WORDS, localIsoDate } from '@showbook/shared';

import { OfflineEmptyState } from '../../components/OfflineEmptyState';
import { Button } from '../../components/design-system';
import { TicketFrame, TicketGone, TicketReviewPage, type TicketAnswers } from '../../components/import/TicketReview';
import { Wallet } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { trpc } from '@/lib/trpc';
import { passFormParams, passFromParams } from '@/lib/wallet/pass-params';

export default function WalletTicketScreen(): React.JSX.Element {
  const params = useLocalSearchParams();
  const router = useRouter();
  const network = useNetwork();
  const utils = trpc.useUtils();
  const [pass] = React.useState(() => passFromParams(params));
  // One per pass: the same save sent twice adds one show.
  const [newId] = React.useState(() => Crypto.randomUUID());
  const [answers, setAnswers] = React.useState<TicketAnswers>({ edits: {} });

  const query = trpc.wallet.review.useQuery(
    { pass, ...answers },
    { placeholderData: (before) => before, retry: false, enabled: network.online },
  );
  const review = query.data?.open ? query.data : null;

  const refresh = () => Promise.all([utils.wallet.invalidate(), utils.shows.invalidate()]);
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/add'));
  const byHand = () =>
    router.replace({ pathname: '/add/form', params: passFormParams(pass, answers.edits) });
  const save = trpc.wallet.save.useMutation({
    onSuccess: ({ showId }) => {
      void refresh();
      if (showId) router.replace(`/show/${showId}`);
    },
    // No answer doesn't mean it wasn't saved: look again.
    onError: () => void refresh(),
  });

  if (!review) {
    const hand = <Button label={IMPORT_WORDS.byHand} variant="secondary" onPress={byHand} testID="wallet-by-hand" />;
    if (!network.online) {
      return (
        <TicketFrame title={IMPORT_WORDS.review} intro="" onBack={leave}>
          <OfflineEmptyState
            title="Ticket review needs a connection"
            subtitle="You can enter the details by hand now. They are saved when you are back online."
          />
          {hand}
        </TicketFrame>
      );
    }
    if (query.isPending) return <TicketFrame title={IMPORT_WORDS.review} intro="Opening your ticket…" onBack={leave} />;
    const closed = query.data && !query.data.open ? query.data : null;
    const copy = closedCopy(closed?.status);
    return (
      <TicketGone
        title={closed ? copy.title : 'We couldn’t check this ticket'}
        intro={closed ? copy.intro : 'Your shows are unchanged.'}
        onBack={leave}
      >
        {closed ? null : hand}
        {closed ? (
          <Button label="View show" onPress={() => router.replace(`/show/${closed.showId}`)} style={{ flexGrow: 1 }} />
        ) : (
          <Button label="Try again" onPress={() => void query.refetch()} style={{ flexGrow: 1 }} />
        )}
      </TicketGone>
    );
  }

  return (
    <TicketReviewPage
      review={review}
      answers={answers}
      onAnswers={setAnswers}
      intake={{
        source: 'wallet',
        from: { Icon: Wallet, title: IMPORT_WORDS.wallet, text: IMPORT_WORDS.walletSource },
        offline: 'You’re offline. Nothing is saved yet.',
        movable: !review.known,
        stale: query.isPlaceholderData,
        saving: save.isPending,
        // Once the pass is on a show, a lost answer has been found.
        problem: save.error && !review.known ? IMPORT_WORDS.unsure : save.data?.changed ? IMPORT_WORDS.changed : null,
        lookAgain: () => void utils.wallet.review.invalidate(),
        onChange: save.reset,
        // The server saves this only if it is still what the page shows.
        onSave: () => save.mutate({ id: newId, pass, ...answers, seen: review.seen, clientToday: localIsoDate() }),
        onSkip: leave,
        onLeave: leave,
        // The form puts a pass on the show it fits, against an answer given here.
        ...(!answers.choice && { onByHand: byHand }),
      }}
    />
  );
}
