import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { TRPC_CLIENT_BATCH_SIZE } from '@showbook/shared';
import {
  bodyRejectedResponse,
  readCappedRequest,
  TRPC_MAX_ANONYMOUS_BODY_BYTES,
  TRPC_MAX_BATCH_SIZE,
  TRPC_MAX_BODY_BYTES,
} from '../trpc-request-limits';

const post = (body: BodyInit) =>
  new Request('http://localhost/api/trpc/telemetry.logEvent?batch=1', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
    body,
  });

describe('readCappedRequest', () => {
  it('hands back a request with the same url, headers and body', async () => {
    const res = await readCappedRequest(post('{"0":1}'), { signedIn: false });
    assert.ok(res.ok);
    assert.equal(res.request.url, 'http://localhost/api/trpc/telemetry.logEvent?batch=1');
    assert.equal(res.request.headers.get('authorization'), 'Bearer t');
    assert.equal(await res.request.text(), '{"0":1}');
  });

  it('passes a GET through untouched', async () => {
    const req = new Request('http://localhost/api/trpc/x');
    const res = await readCappedRequest(req, { signedIn: false });
    assert.ok(res.ok && res.request === req);
  });

  it('caps a signed-out body far below a signed-in one', async () => {
    const body = 'x'.repeat(TRPC_MAX_ANONYMOUS_BODY_BYTES + 1);
    assert.deepEqual(await readCappedRequest(post(body), { signedIn: false }), {
      ok: false,
      reason: 'too_large',
    });
    assert.ok((await readCappedRequest(post(body), { signedIn: true })).ok);
  });

  it('stops reading at the signed-in cap instead of buffering the rest', async () => {
    let sent = 0;
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.length;
        controller.enqueue(chunk);
      },
    });
    const req = new Request('http://localhost/api/trpc/x', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const res = await readCappedRequest(req, { signedIn: true });
    assert.deepEqual(res, { ok: false, reason: 'too_large' });
    assert.ok(sent <= TRPC_MAX_BODY_BYTES + 3 * chunk.length);
  });

  it('reports a body that breaks off', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => controller.error(new Error('reset')),
    });
    const req = new Request('http://localhost/api/trpc/x', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit);
    assert.deepEqual(await readCappedRequest(req, { signedIn: true }), {
      ok: false,
      reason: 'read_failed',
    });
  });
});

it('the clients batch within what the server accepts', () => {
  assert.ok(TRPC_CLIENT_BATCH_SIZE <= TRPC_MAX_BATCH_SIZE);
});

describe('bodyRejectedResponse', () => {
  const url = 'http://localhost/api/trpc/enrichment.extractCast,shows.list?batch=1';

  it('tells a signed-out client its session is gone, once per call in the batch', async () => {
    const res = bodyRejectedResponse(url, { reason: 'too_large', signedIn: false });
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.deepEqual(
      body.map((e: { error: { json: { data: unknown } } }) => e.error.json.data),
      [
        { code: 'UNAUTHORIZED', httpStatus: 401, path: 'enrichment.extractCast', dailyLimit: null },
        { code: 'UNAUTHORIZED', httpStatus: 401, path: 'shows.list', dailyLimit: null },
      ],
    );
  });

  it('is a plain error object for a call that was not batched', async () => {
    const res = bodyRejectedResponse('http://localhost/api/trpc/enrichment.extractCast', {
      reason: 'too_large',
      signedIn: true,
    });
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error.json.data.code, 'PAYLOAD_TOO_LARGE');
  });
});
