import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exportAccountData, exportFileName, isPickerCancel, type ExportDeps } from '../export-data';

const now = () => new Date(2026, 11, 9, 23, 30);

function deps(patch: Partial<ExportDeps> = {}) {
  const calls: { url: string; auth: string | undefined }[] = [];
  const delivered: { name: string; json: string }[] = [];
  const value: ExportDeps = {
    fetch: async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization });
      return { ok: true, status: 200, text: async () => '{"shows":[]}' };
    },
    deliver: async (name, json) => {
      delivered.push({ name, json });
      return true;
    },
    now,
    ...patch,
  };
  return { value, calls, delivered };
}

describe('exportAccountData', () => {
  it('fetches with the session token and hands over a dated file', async () => {
    const d = deps();
    assert.equal(await exportAccountData('https://example.test/', 'tok', d.value), 'saved');
    assert.deepEqual(d.calls, [
      { url: 'https://example.test/api/account/export', auth: 'Bearer tok' },
    ]);
    assert.deepEqual(d.delivered, [{ name: 'showbook-2026-12-09.json', json: '{"shows":[]}' }]);
  });

  it('never saves an error page as the export', async () => {
    const d = deps({ fetch: async () => ({ ok: false, status: 401, text: async () => 'no' }) });
    await assert.rejects(exportAccountData('https://example.test', 'tok', d.value), /401/);
    assert.equal(d.delivered.length, 0);
  });

  it('treats backing out as canceled, and anything else as a failure', async () => {
    const run = (deliver: ExportDeps['deliver']) =>
      exportAccountData('https://example.test', 'tok', deps({ deliver }).value);
    assert.equal(await run(async () => false), 'canceled');
    assert.equal(
      await run(async () => {
        throw Object.assign(new Error('nope'), { code: 'ERR_PICKER_CANCELLED' });
      }),
      'canceled',
    );
    await assert.rejects(
      run(async () => {
        throw new Error('disk full');
      }),
      /disk full/,
    );
  });

  it('works without an injected clock', () => {
    assert.match(exportFileName(new Date()), /^showbook-\d{4}-\d{2}-\d{2}\.json$/);
    assert.equal(isPickerCancel(null), false);
    assert.equal(isPickerCancel(new Error('File picking was canceled')), true);
  });
});
