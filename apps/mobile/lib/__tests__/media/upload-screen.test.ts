import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { finishUploadBatch, whileMounted } from '../../media/upload-screen';

describe('finishUploadBatch', () => {
  it('refreshes, resets and stays put after a clean batch on screen', () => {
    assert.deepEqual(finishUploadBatch({ mounted: true, overQuotaHit: false }), {
      invalidateMediaList: true,
      resetScreen: true,
      redirectTo: null,
    });
  });

  it('redirects to the over-quota screen while the user is still there', () => {
    assert.equal(
      finishUploadBatch({ mounted: true, overQuotaHit: true }).redirectTo,
      '/over-quota',
    );
  });

  it('still refreshes the media list after the user left', () => {
    const finish = finishUploadBatch({ mounted: false, overQuotaHit: false });
    assert.equal(finish.invalidateMediaList, true);
    assert.equal(finish.resetScreen, false);
  });

  it('does not redirect a user who left, even over quota', () => {
    const finish = finishUploadBatch({ mounted: false, overQuotaHit: true });
    assert.equal(finish.redirectTo, null);
    assert.equal(finish.invalidateMediaList, true);
  });
});

describe('whileMounted', () => {
  it('passes calls through while mounted and drops them after', () => {
    const mounted = { current: true };
    const seen: number[] = [];
    const set = whileMounted(mounted, (n: number) => {
      seen.push(n);
    });
    set(1);
    mounted.current = false;
    set(2);
    mounted.current = true;
    set(3);
    assert.deepEqual(seen, [1, 3]);
  });
});
