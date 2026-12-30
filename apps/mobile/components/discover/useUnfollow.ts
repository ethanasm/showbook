/**
 * Unfollow a venue or artist, or remove a region: from its action sheet on
 * Discover and from the Following screen. The entry and its Discover rows go
 * at once; offline, the write waits in the outbox.
 */

import { useQueryClient } from '@tanstack/react-query';
import { regionsByAnnouncement, type FacetKey } from '@showbook/shared';
import { getCacheOutbox, invalidateDiscoverFeeds } from '@/lib/cache';
import { useFeedback } from '@/lib/feedback';
import { runOptimisticMutation } from '@/lib/mutations';
import { trpc, type RouterOutput } from '@/lib/trpc';

type UtilsClient = ReturnType<typeof trpc.useUtils>['client'];
type FollowedFeed = RouterOutput<UtilsClient['discover']['followedFeed']['query']>;
type NearbyFeed = RouterOutput<UtilsClient['discover']['nearbyFeed']['query']>;
type PreferencesPayload = RouterOutput<UtilsClient['preferences']['get']['query']>;

export function useUnfollow(): (target: FacetKey, id: string, name: string) => Promise<void> {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();

  return async (target, id, name) => {
    try {
      if (target === 'venues') {
        const key = ['mobile', 'venues', 'followed'];
        const feedKey = ['mobile', 'discover', 'followedFeed'];
        await runOptimisticMutation({
          mutation: 'venues.unfollow',
          input: { venueId: id },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.venues.unfollow.mutate(input),
          optimistic: {
            // Snapshot + prune the feed alongside the followed list, so
            // the venue's rows go with it rather than lingering until the
            // background refetch. Each announcement belongs to exactly one
            // venue, so pruning by venue id is unambiguous. A show inside
            // a followed region stays, from the nearby feed. A digest row
            // only this venue put there goes too (buildDiscoverFeed).
            snapshot: () => ({
              list: queryClient.getQueryData<{ id: string }[]>(key),
              feed: queryClient.getQueryData<FollowedFeed>(feedKey),
            }),
            apply: () => {
              queryClient.setQueryData<{ id: string }[]>(key, (prev) =>
                (prev ?? []).filter((v) => v.id !== id),
              );
              queryClient.setQueryData<FollowedFeed>(feedKey, (prev) =>
                prev ? { ...prev, items: prev.items.filter((it) => it.venue.id !== id) } : prev,
              );
            },
            rollback: (snap) => {
              queryClient.setQueryData(key, snap.list);
              queryClient.setQueryData(feedKey, snap.feed);
            },
          },
          reconcile: () => {
            invalidateDiscoverFeeds(queryClient);
            void utils.venues.list.invalidate();
          },
        });
      } else if (target === 'artists') {
        const key = ['mobile', 'artists', 'followed'];
        await runOptimisticMutation({
          mutation: 'performers.unfollow',
          input: { performerId: id },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.performers.unfollow.mutate(input),
          optimistic: {
            // Feed left untouched on purpose: the artist leaves the menu
            // immediately with the followed list, and an announcement can
            // still belong to the followed-artists feed via a headliner
            // you follow when only a support act was unfollowed: pruning
            // by performer id would wrongly drop those. The refetch in
            // reconcile clears any genuinely orphaned rows.
            snapshot: () => queryClient.getQueryData<{ id: string }[]>(key),
            apply: () => {
              queryClient.setQueryData<{ id: string }[]>(key, (prev) =>
                (prev ?? []).filter((a) => a.id !== id),
              );
            },
            rollback: (snap) => queryClient.setQueryData(key, snap),
          },
          reconcile: () => {
            invalidateDiscoverFeeds(queryClient);
            void utils.performers.list.invalidate();
          },
        });
      } else {
        const key = ['mobile', 'preferences', 'get'];
        const feedKey = ['mobile', 'discover', 'nearbyFeed'];
        await runOptimisticMutation({
          mutation: 'preferences.removeRegion',
          input: { regionId: id },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.preferences.removeRegion.mutate(input),
          optimistic: {
            // As with venues: prune the nearby feed too so the region's
            // rows clear on confirm rather than lingering until the
            // refetch. Regions overlap, so a row another followed region
            // also holds stays.
            snapshot: () => ({
              prefs: queryClient.getQueryData<PreferencesPayload>(key),
              feed: queryClient.getQueryData<NearbyFeed>(feedKey),
            }),
            apply: () => {
              queryClient.setQueryData<PreferencesPayload>(key, (prev) =>
                prev
                  ? {
                      ...prev,
                      regions: (prev.regions ?? []).filter((r) => r.id !== id),
                    }
                  : prev,
              );
              const others = (
                queryClient.getQueryData<PreferencesPayload>(key)?.regions ?? []
              ).filter((r) => r.active);
              queryClient.setQueryData<NearbyFeed>(feedKey, (prev) => {
                if (!prev) return prev;
                const items = prev.items.map((it) =>
                  it.regionId === id ? { ...it, regionId: null } : it,
                );
                const held = regionsByAnnouncement(items, others);
                return { ...prev, items: items.filter((it) => held.has(it.id)) };
              });
            },
            rollback: (snap) => {
              queryClient.setQueryData(key, snap.prefs);
              queryClient.setQueryData(feedKey, snap.feed);
            },
          },
          reconcile: () => {
            invalidateDiscoverFeeds(queryClient);
            // The Discover readers above live under `['mobile', …]` keys,
            // but the region cap in `AddToDiscoverSheet` (and the regions
            // editor) reads the tRPC-native `preferences.get` query — which
            // `invalidateDiscoverFeeds` never touches. Without this the add
            // sheet keeps the pre-delete count and shows "at limit" until a
            // force-quit clears the in-memory cache. Mirrors the native
            // `utils.venues.list` / `utils.performers.list` invalidation the
            // venues / artists branches above already do.
            void utils.preferences.get.invalidate();
          },
        });
      }
      showToast({
        kind: 'success',
        text: target === 'regions' ? `Removed ${name}` : `Unfollowed ${name}`,
      });
    } catch {
      // The outbox owns the queued unfollow; the offline-sync provider
      // replays it. Keep the user informed without alarming them.
      showToast({
        kind: 'info',
        text: "We'll update Discover when you're back online.",
      });
    }
  };
}
