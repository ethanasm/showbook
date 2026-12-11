import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

type Artist = { id: string; name: string; imageUrl: string | null; mbid: string | null };

const state: {
  results: Artist[] | undefined;
  isLoading: boolean;
  isError: boolean;
  isPending: boolean;
  lastQuery: { keyword: string; enabled: boolean } | null;
  mutated: unknown[];
  invalidated: string[];
} = {
  results: [],
  isLoading: false,
  isError: false,
  isPending: false,
  lastQuery: null,
  mutated: [],
  invalidated: [],
};

let lastOptions: { onSuccess?: (d: { performerId: string }) => void } = {};

const invalidator = (name: string) => ({ invalidate: () => { state.invalidated.push(name); } });

mock.module('@/lib/useDebouncedValue', {
  namedExports: { useDebouncedValue: <T,>(v: T) => v },
});

mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        discover: {
          followedArtistsFeed: invalidator('followedArtistsFeed'),
          ingestStatus: invalidator('ingestStatus'),
        },
        performers: { followed: invalidator('followed'), list: invalidator('list') },
      }),
      discover: {
        searchArtists: {
          useQuery: (input: { keyword: string }, opts: { enabled: boolean }) => {
            state.lastQuery = { keyword: input.keyword, enabled: opts.enabled };
            return { data: state.results, isLoading: state.isLoading, isError: state.isError };
          },
        },
      },
      performers: {
        followAttraction: {
          useMutation: (opts: typeof lastOptions) => {
            lastOptions = opts;
            return {
              isPending: state.isPending,
              mutate: (input: unknown) => state.mutated.push(input),
            };
          },
        },
      },
    },
  },
});

let Mod: typeof import('../discover/FollowArtistSearch');
before(async () => {
  Mod = await import('../discover/FollowArtistSearch');
});

beforeEach(() => {
  cleanup();
  state.results = [];
  state.isLoading = false;
  state.isError = false;
  state.isPending = false;
  state.lastQuery = null;
  state.mutated = [];
  state.invalidated = [];
  lastOptions = {};
});

describe('FollowArtistSearch', () => {
  it('renders the rail trigger and opens a focused search field', () => {
    const { getByRole, getByLabelText } = render(<Mod.FollowArtistSearch />);
    fireEvent.click(getByRole('button', { name: 'Follow another artist' }));
    const input = getByLabelText('Search artists to follow');
    assert.equal(document.activeElement, input);
  });

  it('renders the CTA trigger for empty states', () => {
    const { getByRole } = render(<Mod.FollowArtistSearch variant="cta" />);
    assert.ok(getByRole('button', { name: 'Follow an Artist' }));
  });

  it('disables the trigger and shows the hint at the cap', () => {
    const { getByRole, getByText } = render(
      <Mod.FollowArtistSearch atCap capHint="You follow 50 artists" />,
    );
    const btn = getByRole('button', { name: 'Follow another artist' }) as HTMLButtonElement;
    assert.equal(btn.disabled, true);
    assert.equal(btn.title, 'You follow 50 artists');
    assert.ok(getByText('You follow 50 artists'));
  });

  it('does not open by default when at the cap', () => {
    const { getByRole } = render(
      <Mod.FollowArtistSearch variant="cta" defaultOpen atCap capHint="Cap" />,
    );
    const btn = getByRole('button', { name: 'Follow an Artist' }) as HTMLButtonElement;
    assert.equal(btn.disabled, true);
    assert.equal(btn.title, 'Cap');
  });

  it('only queries once two characters are typed', () => {
    const { getByLabelText, queryByText } = render(<Mod.FollowArtistSearch defaultOpen />);
    const input = getByLabelText('Search artists to follow');
    fireEvent.change(input, { target: { value: 'b' } });
    assert.deepEqual(state.lastQuery, { keyword: '', enabled: false });
    assert.equal(queryByText('No artists found'), null);
    fireEvent.change(input, { target: { value: 'bo' } });
    assert.deepEqual(state.lastQuery, { keyword: 'bo', enabled: true });
  });

  it('shows the searching and empty notes', () => {
    state.isLoading = true;
    state.results = undefined;
    const { getByLabelText, getByText, rerender } = render(<Mod.FollowArtistSearch defaultOpen />);
    fireEvent.change(getByLabelText('Search artists to follow'), { target: { value: 'zzz' } });
    assert.ok(getByText('Searching...'));
    state.isLoading = false;
    state.results = [];
    rerender(<Mod.FollowArtistSearch defaultOpen />);
    assert.ok(getByText('No artists found'));
  });

  it('follows a result and closes on success', () => {
    state.results = [
      { id: 'tm1', name: 'Bon Iver', imageUrl: 'https://img/x.jpg', mbid: 'mb-1' },
      { id: 'tm2', name: 'Bonobo', imageUrl: null, mbid: null },
    ];
    const followed: string[] = [];
    const { getByLabelText, getByText, getByRole } = render(
      <Mod.FollowArtistSearch defaultOpen onFollowed={(id) => followed.push(id)} />,
    );
    fireEvent.change(getByLabelText('Search artists to follow'), { target: { value: 'bon' } });
    fireEvent.click(getByText('Bon Iver'));
    fireEvent.click(getByText('Bonobo'));
    assert.deepEqual(state.mutated, [
      { tmAttractionId: 'tm1', name: 'Bon Iver', imageUrl: 'https://img/x.jpg', musicbrainzId: 'mb-1' },
      { tmAttractionId: 'tm2', name: 'Bonobo', imageUrl: undefined, musicbrainzId: undefined },
    ]);

    act(() => lastOptions.onSuccess?.({ performerId: 'p1' }));
    assert.deepEqual(followed, ['p1']);
    assert.deepEqual(state.invalidated.sort(), ['followed', 'followedArtistsFeed', 'ingestStatus', 'list']);
    // Closed again: back to the trigger.
    assert.ok(getByRole('button', { name: 'Follow another artist' }));
  });

  it('disables results while a follow is in flight', () => {
    state.results = [{ id: 'tm1', name: 'Bon Iver', imageUrl: null, mbid: null }];
    state.isPending = true;
    const { getByLabelText, getByText } = render(<Mod.FollowArtistSearch defaultOpen />);
    fireEvent.change(getByLabelText('Search artists to follow'), { target: { value: 'bon' } });
    const result = getByText('Bon Iver').closest('button') as HTMLButtonElement;
    assert.equal(result.disabled, true);
  });

  it('closes on Escape without letting the key reach the panel', () => {
    let reachedWindow = 0;
    const onKey = () => { reachedWindow += 1; };
    window.addEventListener('keydown', onKey);
    try {
      const { getByLabelText, getByRole } = render(<Mod.FollowArtistSearch defaultOpen />);
      const input = getByLabelText('Search artists to follow');
      fireEvent.keyDown(input, { key: 'a' });
      assert.ok(getByLabelText('Search artists to follow'));
      fireEvent.keyDown(input, { key: 'Escape' });
      assert.ok(getByRole('button', { name: 'Follow another artist' }));
      assert.equal(reachedWindow, 1);
    } finally {
      window.removeEventListener('keydown', onKey);
    }
  });

  it('closes on the cancel button', () => {
    const { getByLabelText, getByRole } = render(<Mod.FollowArtistSearch defaultOpen variant="cta" />);
    fireEvent.click(getByLabelText('Cancel artist search'));
    assert.ok(getByRole('button', { name: 'Follow an Artist' }));
  });

  it('hides its own cap hint when the host already shows the limit', () => {
    const { queryByText } = render(
      <Mod.FollowArtistSearch atCap capHint="Maximum 50 artists" showCapHint={false} />,
    );
    assert.equal(queryByText('Maximum 50 artists'), null);
  });

  it('says the search failed instead of "No artists found"', () => {
    state.isError = true;
    state.results = undefined;
    const { getByLabelText, getByText, queryByText } = render(<Mod.FollowArtistSearch defaultOpen />);
    fireEvent.change(getByLabelText('Search artists to follow'), { target: { value: 'bon' } });
    assert.ok(getByText('Search failed. Try again.'));
    assert.equal(queryByText('No artists found'), null);
  });

  it('returns focus to the trigger on Escape, Cancel and a successful follow', () => {
    const { getByLabelText, getByRole, getByText } = render(<Mod.FollowArtistSearch />);
    const trigger = () => getByRole('button', { name: 'Follow another artist' });

    fireEvent.click(trigger());
    fireEvent.keyDown(getByLabelText('Search artists to follow'), { key: 'Escape' });
    assert.equal(document.activeElement, trigger());

    fireEvent.click(trigger());
    fireEvent.click(getByLabelText('Cancel artist search'));
    assert.equal(document.activeElement, trigger());

    state.results = [{ id: 'tm1', name: 'Bon Iver', imageUrl: null, mbid: null }];
    fireEvent.click(trigger());
    fireEvent.change(getByLabelText('Search artists to follow'), { target: { value: 'bon' } });
    fireEvent.click(getByText('Bon Iver'));
    act(() => lastOptions.onSuccess?.({ performerId: 'p1' }));
    assert.equal(document.activeElement, trigger());
  });

  it('closes on Escape from any control in the search, not just the field', () => {
    let reachedWindow = 0;
    const onKey = () => { reachedWindow += 1; };
    window.addEventListener('keydown', onKey);
    try {
      const { getByLabelText, getByRole } = render(<Mod.FollowArtistSearch defaultOpen />);
      fireEvent.keyDown(getByLabelText('Cancel artist search'), { key: 'Escape' });
      assert.ok(getByRole('button', { name: 'Follow another artist' }));
      assert.equal(reachedWindow, 0);
    } finally {
      window.removeEventListener('keydown', onKey);
    }
  });
});
