import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withoutSpotifyFields } from '../account-export';

describe('withoutSpotifyFields', () => {
  it('drops Spotify fields at every depth and keeps the rest', () => {
    const at = new Date('2026-01-01');
    const out = withoutSpotifyFields({
      spotifyPlaylists: [],
      shows: [{ id: 's1', spotifyPrepTrackCount: 3, createdAt: at, notes: null }],
      integrations: { spotify: { connected: false }, appleMusic: { connected: true } },
    });
    assert.deepEqual(out, {
      shows: [{ id: 's1', createdAt: at, notes: null }],
      integrations: { appleMusic: { connected: true } },
    });
  });
});
