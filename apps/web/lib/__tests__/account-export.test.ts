import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasSpotifyData, withoutSpotifyFields } from '../account-export';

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

describe('hasSpotifyData', () => {
  const show = { spotifyPrepTrackCount: null, spotifyPostTrackCount: null };
  const none = {
    shows: [show],
    spotifyPlaylists: [],
    spotifySkippedArtists: [],
    spotifyYearPlaylists: null,
    integrations: { spotify: { connected: false } },
  };

  it('is false when nothing came from Spotify', () => {
    assert.equal(hasSpotifyData(none), false);
    assert.equal(hasSpotifyData({ ...none, spotifyYearPlaylists: {} }), false);
  });

  it('is true for each kind of Spotify data on its own', () => {
    for (const extra of [
      { integrations: { spotify: { connected: true } } },
      { spotifyPlaylists: [{}] },
      { spotifySkippedArtists: ['a1'] },
      { spotifyYearPlaylists: { '2026': 'p1' } },
      { shows: [show, { ...show, spotifyPrepTrackCount: 0 }] },
      { shows: [{ ...show, spotifyPostTrackCount: 2 }] },
    ]) {
      assert.equal(hasSpotifyData({ ...none, ...extra }), true, JSON.stringify(extra));
    }
  });
});
