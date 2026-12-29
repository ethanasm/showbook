import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { requestAppleSession } from '../apple-signin';

const apiUrl = 'https://showbook.example';
const SESSION = { token: 't', user: { id: 'u', email: 'a@b.co', name: 'Ada L', image: null } };
const sheet = (over = {}) => async () => ({
  authorizationCode: 'code',
  fullName: { givenName: 'Ada', familyName: 'L' },
  ...over,
});
const noFetch = (async () => assert.fail('called the server')) as unknown as typeof fetch;

describe('requestAppleSession', () => {
  it('sends the code and the first-time name, and returns the session', async () => {
    const calls: unknown[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push([url, JSON.parse(String(init.body))]);
      return Response.json(SESSION);
    }) as unknown as typeof fetch;
    assert.deepEqual(await requestAppleSession({ apiUrl, openSheet: sheet(), fetchImpl }), SESSION);
    await requestAppleSession({ apiUrl, openSheet: sheet({ fullName: null }), fetchImpl });
    const url = `${apiUrl}/api/auth/apple-token`;
    assert.deepEqual(calls, [
      [url, { code: 'code', name: 'Ada L' }],
      [url, { code: 'code', name: null }],
    ]);
  });

  it('is quiet when the sheet is closed', async () => {
    const openSheet = async () => {
      throw Object.assign(new Error('x'), { code: 'ERR_REQUEST_CANCELED' });
    };
    assert.equal(await requestAppleSession({ apiUrl, openSheet, fetchImpl: noFetch }), null);
  });

  it('reports a failed sheet, a missing code and a refusal', async () => {
    const failing = async () => {
      throw new Error('boom');
    };
    const run = (openSheet: ReturnType<typeof sheet>, status?: number, body?: object) =>
      requestAppleSession({
        apiUrl,
        openSheet,
        fetchImpl: status ? ((async () => Response.json(body ?? {}, { status })) as typeof fetch) : noFetch,
      });
    await assert.rejects(run(failing), /apple_error/);
    await assert.rejects(run(sheet({ authorizationCode: null })), /apple_error/);
    await assert.rejects(run(sheet(), 401), /apple_error/);
    await assert.rejects(run(sheet(), 500), /apple_error/);
    await assert.rejects(run(sheet(), 403, { error: 'at_capacity' }), /at_capacity/);
  });
});
