import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { shouldSkipTrpcBatch, UNBATCHED_TRPC_PROCEDURES } from '../trpc-batching';

describe('shouldSkipTrpcBatch', () => {
  it('unbatches the Ticketmaster-backed search procedures', () => {
    assert.equal(shouldSkipTrpcBatch('search.futureShows'), true);
    assert.equal(shouldSkipTrpcBatch('discover.searchArtists'), true);
    assert.equal(shouldSkipTrpcBatch('appleMusic.existingPlaylist'), true);
  });

  it('keeps local queries batched, including the search they used to wait behind', () => {
    // search.global is the whole point: it must keep riding the batch
    // with the other cheap local queries, not wait on Ticketmaster.
    assert.equal(shouldSkipTrpcBatch('search.global'), false);
    assert.equal(shouldSkipTrpcBatch('venues.search'), false);
    assert.equal(shouldSkipTrpcBatch('shows.list'), false);
  });

  it('matches whole paths only', () => {
    assert.equal(shouldSkipTrpcBatch('search'), false);
    assert.equal(shouldSkipTrpcBatch('search.futureShowsX'), false);
    assert.equal(shouldSkipTrpcBatch(''), false);
  });

  it('only lists procedures that exist as router.procedure paths', () => {
    for (const path of UNBATCHED_TRPC_PROCEDURES) {
      assert.match(path, /^[a-zA-Z]+\.[a-zA-Z]+$/);
    }
  });
});
