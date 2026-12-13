import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import type { InboundResult } from '@showbook/api';

// The handler pulls in `@showbook/api`, whose tRPC instance refuses to
// initialise where `window` exists unless NODE_ENV is "test". The web test
// setup registers jsdom for the component tests, so say so before loading it.
const previousNodeEnv = process.env.NODE_ENV;
Object.assign(process.env, { NODE_ENV: 'test' });

let api: typeof import('@showbook/api');
let handleInboundEmail: typeof import('../inbound-email').handleInboundEmail;
const RECIPIENT_HEADER = 'x-showbook-recipient';
const SIGNATURE_HEADER = 'x-showbook-signature';
const TIMESTAMP_HEADER = 'x-showbook-timestamp';

const SECRET = 'k'.repeat(40);
const RECIPIENT = 'tickets+abcdefghijklmnopqrstuvwx@in.example.test';
const ENV_KEYS = ['INBOUND_EMAIL_DOMAIN', 'INBOUND_EMAIL_SECRET', 'SHOWBOOK_INBOUND_EMAIL_MAX_BYTES'];

function signedRequest(
  body: string,
  overrides: { secret?: string; timestamp?: string; recipient?: string | null; drop?: string } = {},
): Request {
  const bytes = new TextEncoder().encode(body);
  const timestamp = overrides.timestamp ?? String(Math.floor(Date.now() / 1000));
  const headers = new Headers({
    [TIMESTAMP_HEADER]: timestamp,
    [RECIPIENT_HEADER]: RECIPIENT,
    [SIGNATURE_HEADER]: api.signInboundEmail({
      secret: overrides.secret ?? SECRET,
      timestamp,
      recipient: RECIPIENT,
      body: bytes,
    }),
  });
  if (overrides.recipient) headers.set(RECIPIENT_HEADER, overrides.recipient);
  if (overrides.drop) headers.delete(overrides.drop);
  return new Request('http://localhost/api/inbound-email', {
    method: 'POST',
    headers,
    body: bytes.byteLength > 0 ? bytes : undefined,
  });
}

function recorder(result: InboundResult | Error) {
  const calls: Array<{ recipient: string; raw: Uint8Array }> = [];
  const process = async (args: { recipient: string; raw: Uint8Array }) => {
    calls.push(args);
    if (result instanceof Error) throw result;
    return result;
  };
  return { calls, process };
}

describe('handleInboundEmail', () => {
  before(async () => {
    api = await import('@showbook/api');
    ({ handleInboundEmail } = await import('../inbound-email'));
    // The Worker hardcodes these names; a rename has to be a deliberate one.
    assert.equal(api.RECIPIENT_HEADER, RECIPIENT_HEADER);
    assert.equal(api.SIGNATURE_HEADER, SIGNATURE_HEADER);
    assert.equal(api.TIMESTAMP_HEADER, TIMESTAMP_HEADER);
  });
  after(() => {
    Object.assign(process.env, { NODE_ENV: previousNodeEnv });
  });
  beforeEach(() => {
    process.env.INBOUND_EMAIL_DOMAIN = 'in.example.test';
    process.env.INBOUND_EMAIL_SECRET = SECRET;
    delete process.env.SHOWBOOK_INBOUND_EMAIL_MAX_BYTES;
  });
  afterEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
  });

  it('is a 404 when the feature is not configured, before reading anything', async () => {
    delete process.env.INBOUND_EMAIL_SECRET;
    const { calls, process: run } = recorder({ outcome: 'pending' });
    const res = await handleInboundEmail(signedRequest('raw message'), run);
    assert.equal(res.status, 404);
    assert.equal(calls.length, 0);
  });

  it('hands a correctly signed message to the pipeline and accepts it', async () => {
    const { calls, process: run } = recorder({ outcome: 'pending' });
    const res = await handleInboundEmail(signedRequest('raw message'), run);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { action: 'accept' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.recipient, RECIPIENT);
    assert.equal(Buffer.from(calls[0]!.raw).toString(), 'raw message');
  });

  it('answers an unknown address exactly like a real one', async () => {
    const known = await handleInboundEmail(
      signedRequest('raw message'),
      recorder({ outcome: 'pending' }).process,
    );
    const unknown = await handleInboundEmail(
      signedRequest('raw message'),
      recorder({ outcome: 'unknown_recipient' }).process,
    );
    assert.equal(unknown.status, known.status);
    assert.deepEqual(await unknown.json(), await known.json());
  });

  it('passes a bounce reason through', async () => {
    const { process: run } = recorder({ outcome: 'daily_limit', reject: 'Try again tomorrow.' });
    const res = await handleInboundEmail(signedRequest('raw message'), run);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { action: 'reject', reason: 'Try again tomorrow.' });
  });

  it('rejects a bad, stale or incomplete signature without running the pipeline', async () => {
    const stale = String(Math.floor(Date.now() / 1000) - 3600);
    const requests = [
      signedRequest('raw message', { secret: 'z'.repeat(40) }),
      signedRequest('raw message', { timestamp: stale }),
      // Signed for one recipient, delivered claiming another.
      signedRequest('raw message', { recipient: 'tickets+zzzzzzzzzzzzzzzzzzzzzzzz@in.example.test' }),
      signedRequest('raw message', { drop: SIGNATURE_HEADER }),
      signedRequest('raw message', { drop: RECIPIENT_HEADER }),
      signedRequest('raw message', { drop: TIMESTAMP_HEADER }),
    ];
    for (const request of requests) {
      const { calls, process: run } = recorder({ outcome: 'pending' });
      const res = await handleInboundEmail(request, run);
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { error: 'Unauthorized' });
      assert.equal(calls.length, 0);
    }
  });

  it('refuses a message over the size cap', async () => {
    process.env.SHOWBOOK_INBOUND_EMAIL_MAX_BYTES = '10';
    const { calls, process: run } = recorder({ outcome: 'pending' });
    const res = await handleInboundEmail(signedRequest('x'.repeat(11)), run);
    assert.equal(res.status, 413);
    assert.equal(calls.length, 0);

    const fits = await handleInboundEmail(signedRequest('x'.repeat(10)), run);
    assert.equal(fits.status, 200);
  });

  it('accepts a signed empty message without running the pipeline', async () => {
    const { calls, process: run } = recorder({ outcome: 'pending' });
    const res = await handleInboundEmail(signedRequest(''), run);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { action: 'accept' });
    assert.equal(calls.length, 0);
  });

  /** A request whose headers pass the pre-check, with a body of the test's choosing. */
  function streamedRequest(body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}): Request {
    return new Request('http://localhost/api/inbound-email', {
      method: 'POST',
      headers: {
        [TIMESTAMP_HEADER]: String(Math.floor(Date.now() / 1000)),
        [RECIPIENT_HEADER]: RECIPIENT,
        [SIGNATURE_HEADER]: 'a'.repeat(64),
        ...headers,
      },
      body,
      // @ts-expect-error -- Node needs `duplex` for a streamed request body.
      duplex: 'half',
    });
  }

  it('is a 400 when the body stream breaks', async () => {
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error('socket reset'));
      },
    });
    const res = await handleInboundEmail(streamedRequest(broken), recorder({ outcome: 'pending' }).process);
    assert.equal(res.status, 400);
  });

  it('turns away unsigned, stale or malformed requests without reading the body', async () => {
    const stale = String(Math.floor(Date.now() / 1000) - 3600);
    const bad: Array<Record<string, string>> = [
      { [SIGNATURE_HEADER]: '' },
      { [RECIPIENT_HEADER]: '' },
      { [TIMESTAMP_HEADER]: stale },
      { [SIGNATURE_HEADER]: 'not-a-signature' },
    ];
    for (const headers of bad) {
      let pulled = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          controller.enqueue(new Uint8Array(1024));
        },
      });
      const { calls, process: run } = recorder({ outcome: 'pending' });
      const res = await handleInboundEmail(streamedRequest(body, headers), run);
      assert.equal(res.status, 401);
      // At most what the stream buffers ahead by itself; never the megabytes.
      assert.ok(pulled <= 1, `pulled ${pulled} chunks`);
      assert.equal(calls.length, 0);
    }
  });

  it('stops reading a body that is over the cap', async () => {
    process.env.SHOWBOOK_INBOUND_EMAIL_MAX_BYTES = '2048';
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    const res = await handleInboundEmail(streamedRequest(endless), recorder({ outcome: 'pending' }).process);
    assert.equal(res.status, 413);
    assert.ok(pulled <= 5, `pulled ${pulled} chunks of an endless body`);
  });

  it('is a 503 when the LLM provider is down, so the sender retries later', async () => {
    const { process: run } = recorder(new api.InboundRetryError('LLM provider unavailable'));
    const res = await handleInboundEmail(signedRequest('raw message'), run);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('retry-after'), '300');
    assert.deepEqual(await res.json(), { error: 'Try again later' });
  });

  it('is a 500 when the pipeline throws, so the sender retries', async () => {
    const { process: run } = recorder(new Error('database is down'));
    const res = await handleInboundEmail(signedRequest('raw message'), run);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'Processing failed' });
  });
});
