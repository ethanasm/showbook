import { before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

const require = createRequire(import.meta.url);

const NASHVILLE = { placeId: 'nash', displayName: 'Nashville', formattedAddress: 'TN, USA' };
type Options = { onSuccess: (region: { cityName: string }) => void };

const state = { searchFailed: false, error: null as { message: string } | null };
let options: Options;
const added: unknown[] = [];
const toasts: string[] = [];
const invalidated: string[] = [];
const invalidator = (name: string) => ({ invalidate: async () => { invalidated.push(name); } });

// By resolved path: the code under test loads sonner's CommonJS build.
mock.module(pathToFileURL(require.resolve('sonner')).href, { namedExports: { toast: { success: (text: string) => toasts.push(text) } } });
mock.module('@/lib/usePlaceSearch', {
  namedExports: {
    usePlaceSearch: (query: string, opts: { enabled: boolean }) => ({
      debouncedQuery: query,
      results: opts.enabled && query && !state.searchFailed ? [NASHVILLE] : [],
      isSearching: false,
      isSearchError: state.searchFailed,
      dailyLimit: null,
      fetchPlaceDetails: async () => ({ city: 'Nashville', latitude: 36.16, longitude: -86.78 }),
    }),
  },
});
mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        preferences: { get: invalidator('preferences.get') },
        discover: { nearbyFeed: invalidator('nearbyFeed'), ingestStatus: invalidator('ingestStatus') },
      }),
      preferences: {
        addRegion: {
          useMutation: (opts: Options) => {
            options = opts;
            return {
              mutate: (input: unknown) => added.push(input),
              isPending: false,
              isError: state.error !== null,
              error: state.error,
            };
          },
        },
      },
    },
  },
});

let CityPrompt: typeof import('../CityPrompt').CityPrompt;
before(async () => {
  ({ CityPrompt } = await import('../CityPrompt'));
});
beforeEach(() => {
  cleanup();
  state.searchFailed = false;
  state.error = null;
  added.length = toasts.length = invalidated.length = 0;
});

describe('CityPrompt', () => {
  it('saves the city picked from the suggestions and says what happens next', async () => {
    let done = 0;
    const view = render(<CityPrompt onAdded={() => { done += 1; }} />);
    const submit = view.getByRole('button', { name: "Show me what's on" }) as HTMLButtonElement;
    assert.equal(submit.disabled, true, 'a city has to be picked first');
    assert.equal(view.queryByText(/coordinates/i), null, 'coordinates stay out of the way');

    fireEvent.change(view.getByLabelText('City'), { target: { value: 'Nash' } });
    assert.equal(submit.disabled, true, 'typed text alone is not a place');
    await act(async () => { fireEvent.click(view.getByText('Nashville')); });
    fireEvent.click(submit);
    assert.deepEqual(added, [{ cityName: 'Nashville', latitude: 36.16, longitude: -86.78, radiusMiles: 25 }]);

    options.onSuccess({ cityName: 'Nashville' });
    assert.deepEqual(toasts, ['Loading shows near Nashville into Discover.']);
    assert.deepEqual(invalidated, ['preferences.get', 'nearbyFeed', 'ingestStatus']);
    assert.equal(done, 1);
  });

  it('offers coordinates once city search has failed', () => {
    state.searchFailed = true;
    const view = render(<CityPrompt />);
    fireEvent.change(view.getByLabelText('City'), { target: { value: 'Nash' } });
    assert.ok(view.getAllByText(/manual/i).length > 0);
  });

  it('says why a city could not be saved', () => {
    state.error = { message: 'You can have up to 5 regions.' };
    const view = render(<CityPrompt />);
    assert.match(view.getByRole('alert').textContent!, /Couldn't save your city: You can have up to 5 regions\./);
  });
});
