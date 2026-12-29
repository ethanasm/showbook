import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

type DiffArtist = { id: string; name: string; imageUrl: string | null; genres: string[] };
type ListedArtist = {
  spotifyId: string;
  name: string;
  imageUrl: string | null;
  tmMatch: { tmAttractionId: string; name: string | null; imageUrl?: string | null; musicbrainzId: string | null } | null;
};

const state: {
  diff: { connected: boolean; artists: DiffArtist[] } | undefined;
  listed: ListedArtist[];
  listFails: boolean;
  importFails: boolean;
  importPending: boolean;
  skipped: unknown[];
  imported: unknown[];
  invalidated: string[];
} = {
  diff: undefined,
  listed: [],
  listFails: false,
  importFails: false,
  importPending: false,
  skipped: [],
  imported: [],
  invalidated: [],
};

let skipOpts: {
  onSuccess?: () => void;
  onError?: (err: Error, variables: { spotifyArtistId: string }) => void;
} = {};
let importOpts: { onSuccess?: () => void } = {};

const invalidator = (name: string) => ({ invalidate: async () => { state.invalidated.push(name); } });

mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        setlistIntel: { spotifyFollowsDiff: invalidator('spotifyFollowsDiff') },
        performers: { followed: invalidator('followed'), list: invalidator('list') },
        discover: {
          followedArtistsFeed: invalidator('followedArtistsFeed'),
          ingestStatus: invalidator('ingestStatus'),
        },
      }),
      setlistIntel: {
        spotifyFollowsDiff: { useQuery: () => ({ data: state.diff }) },
        skipSpotifyArtist: {
          useMutation: (opts: typeof skipOpts) => {
            skipOpts = opts;
            return { mutate: (input: unknown) => state.skipped.push(input) };
          },
        },
      },
      spotifyImport: {
        importSelected: {
          useMutation: (opts: typeof importOpts) => {
            importOpts = opts;
            return {
              isPending: state.importPending,
              mutateAsync: async (input: unknown) => {
                if (state.importFails) throw new Error('import failed');
                state.imported.push(input);
                return {};
              },
            };
          },
        },
        listFollowed: {
          useMutation: () => ({
            isPending: false,
            mutateAsync: async () => {
              if (state.listFails) throw new Error('list failed');
              return { artists: state.listed };
            },
          }),
        },
      },
    },
  },
});

let Mod: typeof import('../discover/SpotifyFollowRail');
before(async () => {
  Mod = await import('../discover/SpotifyFollowRail');
});

const ARTISTS: DiffArtist[] = [
  { id: 'sp1', name: 'Phoebe Bridgers', imageUrl: 'https://i.scdn.co/a.jpg', genres: ['indie'] },
  { id: 'sp2', name: 'Lucy Dacus', imageUrl: null, genres: [] },
];

beforeEach(() => {
  cleanup();
  state.diff = { connected: true, artists: ARTISTS.map((a) => ({ ...a })) };
  state.listed = [];
  state.listFails = false;
  state.importFails = false;
  state.importPending = false;
  state.skipped = [];
  state.imported = [];
  state.invalidated = [];
  skipOpts = {};
  importOpts = {};
});

describe('SpotifyFollowRail', () => {
  it('renders nothing while loading, when disconnected, or when empty', () => {
    state.diff = undefined;
    const { container, rerender } = render(<Mod.SpotifyFollowRail />);
    assert.equal(container.innerHTML, '');
    state.diff = { connected: false, artists: ARTISTS };
    rerender(<Mod.SpotifyFollowRail />);
    assert.equal(container.innerHTML, '');
    state.diff = { connected: true, artists: [] };
    rerender(<Mod.SpotifyFollowRail />);
    assert.equal(container.innerHTML, '');
  });

  it('renders a card per artist with text Follow and Hide buttons', () => {
    const { getAllByTestId, getByLabelText, getByText } = render(<Mod.SpotifyFollowRail />);
    assert.equal(getAllByTestId('spotify-follow-rail-card').length, 2);
    assert.ok(getByText('indie'));
    assert.ok(getByText('Spotify'));
    assert.equal(getByLabelText('Hide Lucy Dacus').textContent, 'Hide');
    assert.match(getByLabelText('Follow Lucy Dacus').textContent ?? '', /Follow/);
  });

  it('hides a card optimistically and records the skip', () => {
    const { getByLabelText, getAllByTestId } = render(<Mod.SpotifyFollowRail />);
    fireEvent.click(getByLabelText('Hide Phoebe Bridgers'));
    assert.deepEqual(state.skipped, [{ spotifyArtistId: 'sp1' }]);
    assert.equal(getAllByTestId('spotify-follow-rail-card').length, 1);
    skipOpts.onSuccess?.();
    assert.deepEqual(state.invalidated, ['spotifyFollowsDiff']);
  });

  it('follows a matched artist through importSelected', async () => {
    state.listed = [
      {
        spotifyId: 'sp1',
        name: 'Phoebe Bridgers',
        imageUrl: 'https://i.scdn.co/a.jpg',
        tmMatch: { tmAttractionId: 'tm1', name: null, imageUrl: 'https://s1.ticketm.net/a.jpg', musicbrainzId: 'mb1' },
      },
    ];
    const { getByLabelText, getAllByTestId } = render(<Mod.SpotifyFollowRail />);
    await act(async () => {
      fireEvent.click(getByLabelText('Follow Phoebe Bridgers'));
    });
    assert.deepEqual(state.imported, [
      {
        artists: [
          { tmAttractionId: 'tm1', name: 'Phoebe Bridgers', imageUrl: 'https://s1.ticketm.net/a.jpg', musicbrainzId: 'mb1' },
        ],
      },
    ]);
    assert.equal(getAllByTestId('spotify-follow-rail-card').length, 1);
    importOpts.onSuccess?.();
    assert.deepEqual(state.invalidated.sort(), [
      'followed',
      'followedArtistsFeed',
      'ingestStatus',
      'list',
      'spotifyFollowsDiff',
    ]);
  });

  it('skips an artist with no Ticketmaster match', async () => {
    state.listed = [{ spotifyId: 'sp2', name: 'Lucy Dacus', imageUrl: null, tmMatch: null }];
    const { getByLabelText } = render(<Mod.SpotifyFollowRail />);
    await act(async () => {
      fireEvent.click(getByLabelText('Follow Lucy Dacus'));
    });
    assert.deepEqual(state.imported, []);
    assert.deepEqual(state.skipped, [{ spotifyArtistId: 'sp2' }]);
  });

  it('brings the card back when the follow fails', async () => {
    state.listFails = true;
    const { getByLabelText, getAllByTestId } = render(<Mod.SpotifyFollowRail />);
    await act(async () => {
      fireEvent.click(getByLabelText('Follow Lucy Dacus'));
    });
    assert.equal(getAllByTestId('spotify-follow-rail-card').length, 2);
  });

  it('follows every matched artist at once', async () => {
    state.listed = [
      {
        spotifyId: 'sp1',
        name: 'Phoebe Bridgers',
        imageUrl: null,
        tmMatch: { tmAttractionId: 'tm1', name: 'Phoebe Bridgers', musicbrainzId: null },
      },
      { spotifyId: 'sp2', name: 'Lucy Dacus', imageUrl: null, tmMatch: null },
    ];
    const { getByTestId, getAllByTestId } = render(<Mod.SpotifyFollowRail />);
    await act(async () => {
      fireEvent.click(getByTestId('spotify-follow-rail-follow-all'));
    });
    assert.deepEqual(state.imported, [
      {
        artists: [
          { tmAttractionId: 'tm1', name: 'Phoebe Bridgers', imageUrl: undefined, musicbrainzId: undefined },
        ],
      },
    ]);
    assert.equal(getAllByTestId('spotify-follow-rail-card').length, 1);
  });

  it('does nothing on follow-all when nothing matches, and swallows errors', async () => {
    state.listed = [{ spotifyId: 'sp2', name: 'Lucy Dacus', imageUrl: null, tmMatch: null }];
    const { getByTestId, getAllByTestId } = render(<Mod.SpotifyFollowRail />);
    await act(async () => {
      fireEvent.click(getByTestId('spotify-follow-rail-follow-all'));
    });
    assert.deepEqual(state.imported, []);
    assert.equal(getAllByTestId('spotify-follow-rail-card').length, 2);

    state.listFails = true;
    await act(async () => {
      fireEvent.click(getByTestId('spotify-follow-rail-follow-all'));
    });
    assert.equal(getAllByTestId('spotify-follow-rail-card').length, 2);
  });

  it('disables follow buttons while an import is pending', () => {
    state.importPending = true;
    const { getByLabelText, getByTestId } = render(<Mod.SpotifyFollowRail />);
    assert.equal((getByLabelText('Follow Lucy Dacus') as HTMLButtonElement).disabled, true);
    assert.equal((getByTestId('spotify-follow-rail-follow-all') as HTMLButtonElement).disabled, true);
  });

  it('brings a hidden card back when the skip fails', () => {
    const { getByLabelText, getAllByTestId } = render(<Mod.SpotifyFollowRail />);
    fireEvent.click(getByLabelText('Hide Phoebe Bridgers'));
    assert.equal(getAllByTestId('spotify-follow-rail-card').length, 1);
    act(() => skipOpts.onError?.(new Error('boom'), { spotifyArtistId: 'sp1' }));
    assert.equal(getAllByTestId('spotify-follow-rail-card').length, 2);
  });

  it('brings the cards back when follow-all fails to import', async () => {
    state.importFails = true;
    state.listed = [
      {
        spotifyId: 'sp1',
        name: 'Phoebe Bridgers',
        imageUrl: null,
        tmMatch: { tmAttractionId: 'tm1', name: null, musicbrainzId: null },
      },
    ];
    const { getByTestId, getAllByTestId } = render(<Mod.SpotifyFollowRail />);
    await act(async () => {
      fireEvent.click(getByTestId('spotify-follow-rail-follow-all'));
    });
    assert.equal(getAllByTestId('spotify-follow-rail-card').length, 2);
  });
});
