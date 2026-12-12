import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { canWatchAnnouncement } from '../../discover/watch-eligibility';

describe('canWatchAnnouncement', () => {
  it('allows a stored announcement of a watchable kind', () => {
    assert.equal(canWatchAnnouncement({ kind: 'concert' }), true);
    assert.equal(canWatchAnnouncement({ kind: 'theatre', ephemeral: false }), true);
    assert.equal(canWatchAnnouncement({ kind: 'festival', ephemeral: null }), true);
  });

  it('refuses kinds Showbook does not model as shows', () => {
    assert.equal(canWatchAnnouncement({ kind: 'film' }), false);
    assert.equal(canWatchAnnouncement({ kind: 'unknown' }), false);
  });

  it('refuses a live row that was never stored', () => {
    assert.equal(canWatchAnnouncement({ kind: 'concert', ephemeral: true }), false);
  });
});
