/** The photo viewer fetches the gallery again when its signed links have expired. */

import { afterEach, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';

let dataUpdatedAt = 0;
let refetches = 0;
const idle = { data: undefined, isLoading: false, isFetching: false };
const mutation = () => ({ mutate: () => {}, mutateAsync: async () => ({}), isPending: false });

mock.module('../../lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({}),
      performers: { search: { useQuery: () => idle } },
      media: {
        listForShow: {
          useQuery: () => ({
            data: [
              {
                id: 'a1',
                mediaType: 'photo',
                bytes: 1000,
                urls: { card: '/card.webp', full: '/full.webp' },
                performerIds: [],
              },
            ],
            isLoading: false,
            isFetching: false,
            dataUpdatedAt,
            refetch: async () => { refetches += 1; },
          }),
        },
        listForVenue: { useQuery: () => idle },
        listForPerformer: { useQuery: () => idle },
        getQuota: { useQuery: () => idle },
        createUploadIntent: { useMutation: mutation },
        completeUpload: { useMutation: mutation },
        delete: { useMutation: mutation },
        setPerformers: { useMutation: mutation },
      },
    },
  },
});

let MediaSection: typeof import('../media/MediaSection').MediaSection;
before(async () => {
  ({ MediaSection } = await import('../media/MediaSection'));
});
afterEach(() => {
  cleanup();
  refetches = 0;
});

function failFullPhoto() {
  const view = render(<MediaSection scope="show" showId="s1" />);
  fireEvent.click(view.getByRole('button', { name: 'View photo 1 full size' }));
  fireEvent.error(view.getByRole('dialog').querySelector('img')!);
}

describe('MediaSection photo links', () => {
  it('fetches new links when the ones it has are older than 10 minutes', () => {
    dataUpdatedAt = Date.now() - 11 * 60_000;
    failFullPhoto();
    assert.equal(refetches, 1);
  });

  it('does not keep asking for a photo that fails with a fresh link', () => {
    dataUpdatedAt = Date.now() - 1000;
    failFullPhoto();
    assert.equal(refetches, 0);
  });
});
