/**
 * Venues list — venues the user has shows at, plus followed-only venues.
 *
 * Stack route reachable from Discover, Me and search results. Merges
 * `venues.list` (venues with at least one user show) with
 * `venues.followed` (raw followed rows), both through `useCachedQuery`
 * for warm-start renders. Layout per width class lives in
 * `CatalogListScreen` (phone list, medium two up, tablet split).
 */

import React from 'react';
import { useRouter } from 'expo-router';
import { EmptyStateHero } from '../../components/design-system';
import { EmptyState } from '../../components/EmptyState';
import { VenueCard, type VenueCardVenue } from '../../components/VenueCard';
import { CatalogListScreen } from '../../components/catalog/CatalogListScreen';
import { VenueDetailView } from '../../components/catalog/VenueDetailView';
import { useThemedRefreshControl } from '../../components/PullToRefresh';
import { useAuth } from '@/lib/auth';
import { trpc, type RouterOutput } from '@/lib/trpc';
import { useCachedQuery } from '@/lib/cache';
import { filterByQuery } from '@/lib/list-search';
import { useDebouncedValue } from '@showbook/shared/hooks';

type UtilsClient = ReturnType<typeof trpc.useUtils>['client'];
type VenueListRow = RouterOutput<UtilsClient['venues']['list']['query']>[number];
type FollowedVenueRow = RouterOutput<UtilsClient['venues']['followed']['query']>[number];

export default function VenuesListScreen(): React.JSX.Element {
  const router = useRouter();
  const { token } = useAuth();
  const utils = trpc.useUtils();
  const [query, setQuery] = React.useState('');
  const debouncedQuery = useDebouncedValue(query, 150);

  const listQuery = useCachedQuery<VenueListRow[]>({
    queryKey: ['mobile', 'venues', 'list'],
    queryFn: () => utils.client.venues.list.query(),
    enabled: Boolean(token),
  });

  const followedQuery = useCachedQuery<FollowedVenueRow[]>({
    queryKey: ['mobile', 'venues', 'followed'],
    queryFn: () => utils.client.venues.followed.query(),
    enabled: Boolean(token),
  });

  const merged = React.useMemo<VenueCardVenue[]>(() => {
    const list = listQuery.data ?? [];
    const followed = followedQuery.data ?? [];
    const seen = new Set<string>(list.map((r) => r.id));
    const followedOnly: VenueCardVenue[] = followed
      .filter((r) => !seen.has(r.id))
      .map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        stateRegion: r.stateRegion,
        photoUrl: r.photoUrl,
        googlePlaceId: r.googlePlaceId,
        showCount: 0,
        isFollowed: true,
      }));
    const withShows: VenueCardVenue[] = list
      .map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        stateRegion: r.stateRegion,
        photoUrl: r.photoUrl,
        googlePlaceId: r.googlePlaceId,
        showCount: r.pastShowsCount + r.futureShowsCount,
        isFollowed: r.isFollowed,
      }))
      .sort((a, b) => (b.showCount ?? 0) - (a.showCount ?? 0));
    return [...followedOnly, ...withShows];
  }, [listQuery.data, followedQuery.data]);

  const filtered = React.useMemo(
    () => filterByQuery(merged, debouncedQuery, (v) => [v.name, v.city, v.stateRegion]),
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
      ? 'Your venue collection, from logged shows and follows.'
      : `Your venue collection, from logged shows and follows. ${count} ${count === 1 ? 'venue' : 'venues'}.`;

  return (
    <CatalogListScreen<VenueCardVenue>
      title="Venues"
      blurb={blurb}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
      total={merged.length}
      rows={filtered}
      keyOf={(v) => v.id}
      renderRow={(v, opts) => (
        <VenueCard venue={v} selected={opts.selected} onPress={opts.onPress} testID={`venue-row-${v.id}`} />
      )}
      onOpen={(v) => router.push(`/venues/${v.id}`)}
      renderDetail={(id) => <VenueDetailView key={id} venueId={id} embedded />}
      query={query}
      onQueryChange={setQuery}
      filterLabel="Filter venues"
      noMatchText={`No venues match “${debouncedQuery.trim()}”.`}
      loading={isLoading}
      refreshControl={refreshControl}
      testIDPrefix="venues"
      replacement={
        isErrored ? (
          <EmptyState
            title="Couldn't load venues"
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
            kind="venues"
            title="Map your stages"
            body="Halls, theatres, dive bars, festival grounds — every venue you've played a part of joins the list as soon as you log a show."
            action={{ label: 'Open Discover', onPress: () => router.push('/discover') }}
            secondaryAction={{ label: 'Add a show', onPress: () => router.push('/add') }}
          />
        ) : null
      }
    />
  );
}
