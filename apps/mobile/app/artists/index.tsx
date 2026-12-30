/**
 * Artists list — followed performers + performers tagged in the user's shows.
 *
 * Stack route reachable from Discover, Me and search results. Followed-only
 * entries (no shows yet) come first so they don't fall off the bottom.
 * Merges `performers.list` (artists with at least one user show) with
 * `performers.followed`, both through `useCachedQuery`. Layout per width
 * class lives in `CatalogListScreen` (phone list, medium two up, tablet
 * split).
 */

import React from 'react';
import { useRouter } from 'expo-router';
import { EmptyStateHero } from '../../components/design-system';
import { EmptyState } from '../../components/EmptyState';
import { ArtistCard, type ArtistCardArtist } from '../../components/ArtistCard';
import { CatalogListScreen } from '../../components/catalog/CatalogListScreen';
import { ArtistDetailView } from '../../components/catalog/ArtistDetailView';
import { useThemedRefreshControl } from '../../components/PullToRefresh';
import { useAuth } from '@/lib/auth';
import { trpc, type RouterOutput } from '@/lib/trpc';
import { useCachedQuery } from '@/lib/cache';
import { filterByQuery } from '@/lib/list-search';
import { useDebouncedValue } from '@showbook/shared/hooks';

type UtilsClient = ReturnType<typeof trpc.useUtils>['client'];
type PerformerListRow = RouterOutput<UtilsClient['performers']['list']['query']>[number];
type FollowedPerformerRow = RouterOutput<UtilsClient['performers']['followed']['query']>[number];

export default function ArtistsListScreen(): React.JSX.Element {
  const router = useRouter();
  const { token } = useAuth();
  const utils = trpc.useUtils();
  const [query, setQuery] = React.useState('');
  const debouncedQuery = useDebouncedValue(query, 150);

  const listQuery = useCachedQuery<PerformerListRow[]>({
    queryKey: ['mobile', 'artists', 'list'],
    queryFn: () => utils.client.performers.list.query(),
    enabled: Boolean(token),
  });

  const followedQuery = useCachedQuery<FollowedPerformerRow[]>({
    queryKey: ['mobile', 'artists', 'followed'],
    queryFn: () => utils.client.performers.followed.query(),
    enabled: Boolean(token),
  });

  const merged = React.useMemo<ArtistCardArtist[]>(() => {
    const list = listQuery.data ?? [];
    const followed = followedQuery.data ?? [];
    const seen = new Set<string>(list.map((r) => r.id));
    const followedOnly: ArtistCardArtist[] = followed
      .filter((r) => !seen.has(r.id))
      .map((r) => ({
        id: r.id,
        name: r.name,
        imageUrl: r.imageUrl ?? null,
        showCount: 0,
        lastSeen: null,
        isFollowed: true,
      }));
    const withShows: ArtistCardArtist[] = list.map((r) => ({
      id: r.id,
      name: r.name,
      imageUrl: r.imageUrl ?? null,
      showCount: r.showCount,
      lastSeen: r.lastSeen,
      nextShow: r.nextShow,
      isFollowed: r.isFollowed,
    }));
    return [...followedOnly, ...withShows];
  }, [listQuery.data, followedQuery.data]);

  const filtered = React.useMemo(
    () => filterByQuery(merged, debouncedQuery, (a) => [a.name]),
    [merged, debouncedQuery],
  );

  const isLoading = listQuery.isLoading && followedQuery.isLoading;
  const isErrored =
    !isLoading &&
    listQuery.isError &&
    followedQuery.isError &&
    !listQuery.data &&
    !followedQuery.data;
  const isFetching = listQuery.isFetching || followedQuery.isFetching;
  const refreshControl = useThemedRefreshControl(isFetching && !isLoading, () =>
    Promise.all([listQuery.refetch(), followedQuery.refetch()]),
  );

  const count = filtered.length;
  const blurb =
    merged.length === 0
      ? 'Artists from your shows and follows.'
      : `${count} ${count === 1 ? 'artist' : 'artists'}`;

  return (
    <CatalogListScreen<ArtistCardArtist>
      title="Artists"
      blurb={blurb}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
      total={merged.length}
      rows={filtered}
      keyOf={(a) => a.id}
      renderRow={(a, opts) => (
        <ArtistCard artist={a} selected={opts.selected} onPress={opts.onPress} testID={`artist-row-${a.id}`} />
      )}
      onOpen={(a) => router.push(`/artists/${a.id}`)}
      renderDetail={(id) => <ArtistDetailView key={id} performerId={id} embedded />}
      query={query}
      onQueryChange={setQuery}
      filterLabel="Filter artists"
      noMatchText={`No artists match “${debouncedQuery.trim()}”.`}
      loading={isLoading}
      refreshControl={refreshControl}
      testIDPrefix="artists"
      replacement={
        isErrored ? (
          <EmptyState
            title="Couldn't load artists"
            subtitle="Tap to try again."
            cta={{
              label: 'Try again',
              onPress: () => {
                void Promise.all([listQuery.refetch(), followedQuery.refetch()]);
              },
            }}
          />
        ) : merged.length === 0 ? (
          <EmptyStateHero
            kind="artists"
            title="Build your lineup"
            body="Log a show or follow an artist from Discover and they'll appear here with the rest of your roster."
            action={{ label: 'Open Discover', onPress: () => router.push('/discover') }}
            secondaryAction={{ label: 'Add a show', onPress: () => router.push('/add') }}
          />
        ) : null
      }
    />
  );
}
