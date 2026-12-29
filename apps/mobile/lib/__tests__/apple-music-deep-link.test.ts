import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildAppleMusicOpenPlan } from '../apple-music-deep-link';

const PLAYLIST = 'https://music.apple.com/library/playlist/p.1';

describe('buildAppleMusicOpenPlan', () => {
  it('opens the library on iOS, never the playlist link the Music app refuses', () => {
    const plan = buildAppleMusicOpenPlan(PLAYLIST, 'ios');
    assert.equal(plan.libraryOnly, true);
    assert.deepEqual(plan.urls, [
      'music://music.apple.com/library',
      'https://music.apple.com/library',
    ]);
  });

  it('opens a public playlist directly on iOS', () => {
    const url = 'https://music.apple.com/us/playlist/pl.u-Ab1';
    assert.deepEqual(buildAppleMusicOpenPlan(url, 'ios'), { urls: [url], libraryOnly: false });
  });

  it('opens the playlist itself elsewhere', () => {
    for (const os of ['android', 'web']) {
      assert.deepEqual(buildAppleMusicOpenPlan(PLAYLIST, os), {
        urls: [PLAYLIST],
        libraryOnly: false,
      });
    }
  });
});
