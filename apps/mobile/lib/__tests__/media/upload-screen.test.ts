import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { OverQuotaError, UploadCancelledError } from '../../media/errors';
import { finishUploadBatch, uploadQueued, whileMounted } from '../../media/upload-screen';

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

describe('uploadQueued', () => {
  type Row = { id: string; status: string; errorMessage?: string };
  function batch(initial: Row[]) {
    let rows = initial;
    return {
      rows: () => rows,
      patch: (id: string, change: Partial<Row>) => {
        rows = rows.map((r) => (r.id === id ? { ...r, ...change } : r));
      },
      signal: new AbortController().signal,
    };
  }

  it('uploads a failed photo that is queued again', async () => {
    const b = batch([{ id: 'a', status: 'queued' }]);
    let online = false;
    const upload = async (): Promise<void> => {
      if (!online) throw new Error('offline');
    };
    await uploadQueued({ ...b, upload });
    assert.deepEqual(b.rows()[0], {
      id: 'a',
      status: 'failed',
      errorMessage: 'offline',
      progress: 0,
    });
    online = true;
    b.patch('a', { status: 'queued' });
    await uploadQueued({ ...b, upload });
    assert.equal(b.rows()[0]?.status, 'success');
  });

  it('picks up a retry made while other photos upload', async () => {
    const b = batch([
      { id: 'a', status: 'failed' },
      { id: 'b', status: 'queued' },
    ]);
    const sent: string[] = [];
    await uploadQueued({
      ...b,
      upload: async (row) => {
        sent.push(row.id);
        if (row.id === 'b') b.patch('a', { status: 'queued' });
      },
    });
    assert.deepEqual(sent, ['b', 'a']);
  });

  it('stops at a cancel or a full quota', async () => {
    for (const [err, status, overQuotaHit] of [
      [new UploadCancelledError(), 'cancelled', false],
      [new OverQuotaError('Full'), 'failed', true],
    ] as const) {
      const b = batch([
        { id: 'a', status: 'queued' },
        { id: 'b', status: 'queued' },
      ]);
      const done = await uploadQueued({ ...b, upload: async () => Promise.reject(err) });
      assert.deepEqual(done, { overQuotaHit });
      assert.deepEqual(b.rows().map((r) => r.status), [status, 'queued']);
    }
  });
});
