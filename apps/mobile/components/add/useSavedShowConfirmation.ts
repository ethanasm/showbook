/**
 * Post-save confirmation state for the Add tab: a Groq-summarized
 * recap (with a deterministic placeholder until it lands), plus
 * one-tap follow chips for the show's headliner and venue.
 *
 * Same behaviour as the old chat-first Add screen had. The Add tab
 * calls `show(id)` after an in-place save, and when the `/add/form`
 * modal routes back with `?savedShowId=<id>`.
 */

import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { deriveFollowSuggestions, type FollowSeedEntity } from '@showbook/shared';

import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { askFollowLimit } from '@/lib/follow-limit';
import { toUserMessage } from '@/lib/errors';
import { runOptimisticMutation } from '@/lib/mutations';
import { getCacheOutbox } from '@/lib/cache';
import { isConversationKind, type SessionRecentShow } from '@/lib/conversationMemory';

export type FollowChip = FollowSeedEntity & {
  type: 'performer' | 'venue';
  state: 'idle' | 'pending' | 'done';
};

export interface SavedShowConfirmation {
  showId: string;
  message: string;
}

export interface UseSavedShowConfirmation {
  confirmation: SavedShowConfirmation | null;
  chips: FollowChip[];
  show: (showId: string) => void;
  dismiss: () => void;
  follow: (chip: FollowChip) => Promise<void>;
}

/**
 * @param onRemember called with the canonical saved show so chat can
 *   resolve pronoun follow-ups ("I also saw him in 2016").
 */
export function useSavedShowConfirmation(
  onRemember: (entry: SessionRecentShow) => void,
): UseSavedShowConfirmation {
  // The recap falls back to the plain "Saved." line, so a daily limit on
  // it needs no toast.
  const summarize = trpc.enrichment.summarizeShowSaved.useMutation({
    meta: { dailyLimitToast: false },
  });
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();

  const [confirmation, setConfirmation] = React.useState<SavedShowConfirmation | null>(null);
  const [followSeed, setFollowSeed] = React.useState<{
    showId: string;
    chips: FollowChip[];
  } | null>(null);

  // Refs so `show` keeps a stable identity for effects that call it.
  const summarizeRef = React.useRef(summarize);
  summarizeRef.current = summarize;
  const onRememberRef = React.useRef(onRemember);
  onRememberRef.current = onRemember;

  const show = React.useCallback(
    (showId: string) => {
      setConfirmation({ showId, message: 'Saved. Polishing the recap…' });
      setFollowSeed(null);

      summarizeRef.current
        .mutateAsync({ showId })
        .then((res) => {
          setConfirmation((prev) =>
            prev && prev.showId === showId ? { showId, message: res.message } : prev,
          );
        })
        .catch(() => {
          // Best-effort: leave the placeholder copy in place.
        });

      // Canonical record (post-matchOrCreate*) for follow chips and
      // conversation memory: the form may have changed the headliner
      // or venue after chat filled it.
      utils.client.shows.detail
        .query({ showId })
        .then(async (detail) => {
          if (!detail) return;
          try {
            const [followedPerformers, followedVenues] = await Promise.all([
              utils.client.performers.followed.query().catch(() => []),
              utils.client.venues.followed.query().catch(() => []),
            ]);
            const suggestions = deriveFollowSuggestions(detail, {
              followedPerformerIds: followedPerformers.map((p) => p.id),
              followedVenueIds: followedVenues.map((v) => v.id),
            });
            const chips: FollowChip[] = [];
            if (suggestions.performer) {
              chips.push({ ...suggestions.performer, type: 'performer', state: 'idle' });
            }
            if (suggestions.venue) {
              chips.push({ ...suggestions.venue, type: 'venue', state: 'idle' });
            }
            if (chips.length > 0) setFollowSeed({ showId, chips });
          } catch {
            // No chips; the card still works without them.
          }

          const performers = [...(detail.showPerformers ?? [])].sort(
            (a, b) => a.sortOrder - b.sortOrder,
          );
          const headliner =
            detail.productionName ??
            performers.find((p) => p.role === 'headliner')?.performer.name ??
            '';
          if (!headliner) return;
          onRememberRef.current({
            headliner,
            date: detail.date,
            venue: detail.venue?.name ?? null,
            kind: isConversationKind(detail.kind) ? detail.kind : null,
          });
        })
        .catch(() => {
          // Best-effort enrichment.
        });
    },
    [utils],
  );

  const dismiss = React.useCallback(() => {
    setConfirmation(null);
    setFollowSeed(null);
  }, []);

  const follow = React.useCallback(
    async (chip: FollowChip) => {
      const setChipState = (state: FollowChip['state']) =>
        setFollowSeed((prev) =>
          prev
            ? {
                ...prev,
                chips: prev.chips.map((c) => (c.type === chip.type ? { ...c, state } : c)),
              }
            : prev,
        );
      setChipState('pending');
      const followedKey =
        chip.type === 'performer'
          ? ['mobile', 'artists', 'followed']
          : ['mobile', 'venues', 'followed'];
      // Append the followed row so Discover sees the follow before the refetch.
      const optimistic = {
        snapshot: () => queryClient.getQueryData<{ id: string }[]>(followedKey),
        apply: () => {
          queryClient.setQueryData<{ id: string }[]>(followedKey, (prev) => {
            const list = prev ?? [];
            if (list.some((row) => row.id === chip.id)) return list;
            return [...list, { id: chip.id }];
          });
        },
        rollback: (snap: { id: string }[] | undefined) =>
          queryClient.setQueryData(followedKey, snap),
      };
      try {
        if (chip.type === 'performer') {
          await runOptimisticMutation({
            mutation: 'performers.follow',
            input: { performerId: chip.id },
            outbox: getCacheOutbox(),
            call: (input) => utils.client.performers.follow.mutate(input),
            optimistic,
            reconcile: () => {
              void utils.performers.followed.invalidate();
            },
          });
        } else {
          await runOptimisticMutation({
            mutation: 'venues.follow',
            input: { venueId: chip.id },
            outbox: getCacheOutbox(),
            call: (input) => utils.client.venues.follow.mutate(input),
            optimistic,
            reconcile: () => {
              void utils.venues.followed.invalidate();
            },
          });
        }
        setChipState('done');
      } catch (err) {
        const asked = await askFollowLimit(err, (replacing) =>
          chip.type === 'performer'
            ? utils.client.performers.follow.mutate({ performerId: chip.id, replacing })
            : utils.client.venues.follow.mutate({ venueId: chip.id, replacing }),
        );
        setChipState(asked ? 'done' : 'idle');
        if (asked !== null) return;
        showToast({
          kind: 'error',
          text: toUserMessage(err, `Couldn't follow ${chip.name} — try again`),
        });
      }
    },
    [queryClient, utils, showToast],
  );

  const chips =
    followSeed && confirmation && followSeed.showId === confirmation.showId
      ? followSeed.chips
      : [];

  return { confirmation, chips, show, dismiss, follow };
}
