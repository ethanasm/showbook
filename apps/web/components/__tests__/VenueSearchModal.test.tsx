import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';

type Venue = { id: string; name: string; city: string | null; stateRegion: string | null; googlePlaceId: string | null };
type Place = { placeId: string; displayName: string; formattedAddress: string };

const state: {
  venues: Venue[] | undefined;
  loading: boolean;
  places: Place[];
  searching: boolean;
  followed: unknown[];
  created: unknown[];
} = { venues: [], loading: false, places: [], searching: false, followed: [], created: [] };

type Opts = { onSuccess?: (data: unknown, variables: { venueId: string }) => void };
let followOpts: Opts = {};
let createOpts: { onSuccess?: (venue: { id: string }) => void } = {};

mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      venues: {
        search: { useQuery: () => ({ data: state.venues, isLoading: state.loading }) },
        follow: {
          useMutation: (opts: Opts) => {
            followOpts = opts;
            return { isPending: false, mutate: (v: unknown) => state.followed.push(v) };
          },
        },
        createFromPlace: {
          useMutation: (opts: typeof createOpts) => {
            createOpts = opts;
            return { isPending: false, mutate: (v: unknown) => state.created.push(v) };
          },
        },
      },
    },
  },
});

mock.module('@/lib/usePlaceSearch', {
  namedExports: {
    usePlaceSearch: () => ({ results: state.places, isSearching: state.searching }),
  },
});

let Mod: typeof import('../VenueSearchModal');
before(async () => {
  Mod = await import('../VenueSearchModal');
});

beforeEach(() => {
  cleanup();
  state.venues = [];
  state.loading = false;
  state.places = [];
  state.searching = false;
  state.followed = [];
  state.created = [];
});

function open() {
  const followed: string[] = [];
  let closed = 0;
  const utils = render(
    <Mod.VenueSearchModal onClose={() => closed++} onFollowed={(id) => followed.push(id)} />,
  );
  return { ...utils, followed, closed: () => closed };
}

describe('VenueSearchModal', () => {
  it('is a dialog titled "Follow a venue" that asks for 2 characters', () => {
    const { getByRole, getByText } = open();
    assert.ok(getByRole('dialog', { name: 'Follow a venue' }));
    assert.ok(getByText('Type at least 2 characters to search'));
    assert.equal(document.activeElement, getByRole('searchbox', { name: 'Search venues' }));
  });

  it('shows searching, then no results', () => {
    const { getAllByText, getByRole, getByText, rerender } = open();
    state.loading = true;
    fireEvent.change(getByRole('searchbox'), { target: { value: 'zz' } });
    assert.ok(getByText('Searching...'));
    state.loading = false;
    rerender(<Mod.VenueSearchModal onClose={() => {}} onFollowed={() => {}} />);
    // The visible hint, plus the one status line a screen reader announces.
    assert.equal(getAllByText('No venues found').length, 2);
    assert.equal(getByRole('status').textContent, 'No venues found');
  });

  it('follows a known venue, then reports it and closes', () => {
    state.venues = [
      { id: 'v1', name: 'Irving Plaza', city: 'New York', stateRegion: 'NY', googlePlaceId: 'p1' },
    ];
    state.places = [
      { placeId: 'p1', displayName: 'Irving Plaza', formattedAddress: 'dup' },
      { placeId: 'p2', displayName: 'Webster Hall', formattedAddress: '125 E 11th St' },
    ];
    const { getByRole, getAllByRole, getByText, followed, closed } = open();
    fireEvent.change(getByRole('searchbox'), { target: { value: 'pl' } });
    // The Places duplicate of a known venue is hidden.
    assert.equal(getAllByRole('button', { name: /Irving Plaza/ }).length, 1);
    assert.ok(getByText('From Google Places'));
    assert.ok(getByText('New York, NY'));
    assert.equal(getByRole('status').textContent, '2 venues found');

    fireEvent.click(getByRole('button', { name: /Irving Plaza/ }));
    assert.deepEqual(state.followed, [{ venueId: 'v1' }]);
    followOpts.onSuccess?.(undefined, { venueId: 'v1' });
    assert.deepEqual(followed, ['v1']);
    assert.equal(closed(), 1);
  });

  it('creates a venue from Places and then follows it', () => {
    state.places = [{ placeId: 'p2', displayName: 'Webster Hall', formattedAddress: '125 E 11th St' }];
    const { getByRole, queryByText } = open();
    fireEvent.change(getByRole('searchbox'), { target: { value: 'web' } });
    assert.equal(queryByText('From Google Places'), null);
    assert.equal(getByRole('status').textContent, '1 venue found');
    fireEvent.click(getByRole('button', { name: /Webster Hall/ }));
    assert.deepEqual(state.created, [{ placeId: 'p2' }]);
    createOpts.onSuccess?.({ id: 'v9' });
    assert.deepEqual(state.followed, [{ venueId: 'v9' }]);
  });
});
