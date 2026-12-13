/**
 * The Cloudflare Email Worker (`infra/email-worker`) against the endpoint's
 * own signature check, so the two halves of the scheme cannot drift apart,
 * plus the Worker's mapping of HTTP answers to SMTP outcomes.
 */

import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  RECIPIENT_HEADER,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  signInboundEmail,
  verifyInboundSignature,
} from '../inbound-email/signature';
import worker, {
  handleEmail,
  signRequest,
  type InboundMessage,
} from '../../../../infra/email-worker/src/index';

const SECRET = 'w'.repeat(40);
const RECIPIENT = 'tickets+abcdefghijklmnopqrstuvwx@in.example.test';
const ENV = { INBOUND_URL: 'https://app.example.test/api/inbound-email', INBOUND_SECRET: SECRET };

function fakeMessage(body: string, rawSize?: number) {
  const bytes = new TextEncoder().encode(body);
  const rejections: string[] = [];
  const message: InboundMessage = {
    to: RECIPIENT,
    raw: new Response(bytes).body!,
    rawSize: rawSize ?? bytes.byteLength,
    setReject: (reason) => rejections.push(reason),
  };
  return { message, rejections };
}

function stubFetch(respond: (request: { url: string; init: RequestInit }) => Response) {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return respond({ url, init });
  });
  return requests;
}

afterEach(() => mock.restoreAll());

describe('email Worker', () => {
  it('signs the way the endpoint verifies', async () => {
    const body = new TextEncoder().encode('raw message');
    const signature = await signRequest(SECRET, '1800000000', RECIPIENT, body);
    assert.equal(
      signature,
      signInboundEmail({ secret: SECRET, timestamp: '1800000000', recipient: RECIPIENT, body }),
    );
  });

  it('posts the raw message with headers the endpoint accepts', async () => {
    const requests = stubFetch(() => Response.json({ action: 'accept' }));
    const { message, rejections } = fakeMessage('raw message');
    await worker.email(message, ENV);

    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.url, ENV.INBOUND_URL);
    assert.equal(requests[0]!.init.method, 'POST');
    const headers = new Headers(requests[0]!.init.headers);
    const body = requests[0]!.init.body as Uint8Array;
    assert.equal(Buffer.from(body).toString(), 'raw message');
    assert.equal(headers.get(RECIPIENT_HEADER), RECIPIENT);
    assert.equal(
      verifyInboundSignature({
        secret: SECRET,
        timestamp: headers.get(TIMESTAMP_HEADER),
        recipient: headers.get(RECIPIENT_HEADER),
        signature: headers.get(SIGNATURE_HEADER),
        body,
      }),
      null,
    );
    assert.deepEqual(rejections, []);
  });

  it('bounces with the reason the app gives', async () => {
    stubFetch(() => Response.json({ action: 'reject', reason: 'Daily limit reached.' }));
    const { message, rejections } = fakeMessage('raw message');
    await handleEmail(message, ENV);
    assert.deepEqual(rejections, ['Daily limit reached.']);
  });

  it('bounces with a default reason when the app gives none', async () => {
    stubFetch(() => Response.json({ action: 'reject' }));
    const { message, rejections } = fakeMessage('raw message');
    await handleEmail(message, ENV);
    assert.deepEqual(rejections, ['Message not accepted.']);
  });

  it('bounces an oversized message without sending it anywhere', async () => {
    const requests = stubFetch(() => Response.json({ action: 'accept' }));
    const { message, rejections } = fakeMessage('raw message', 6 * 1024 * 1024);
    await handleEmail(message, ENV);
    assert.equal(requests.length, 0);
    assert.match(rejections[0]!, /too large.*5 MB/);

    const small = fakeMessage('raw message');
    await handleEmail(small.message, { ...ENV, MAX_BYTES: '4' });
    assert.equal(small.rejections.length, 1);
  });

  it('bounces when the app says the message is too large', async () => {
    stubFetch(() => new Response('{}', { status: 413 }));
    const { message, rejections } = fakeMessage('raw message');
    await handleEmail(message, ENV);
    assert.match(rejections[0]!, /too large/);
  });

  it('raises on any other failure so the sender retries', async () => {
    for (const status of [401, 404, 500, 503]) {
      stubFetch(() => new Response('{}', { status }));
      const { message, rejections } = fakeMessage('raw message');
      await assert.rejects(handleEmail(message, ENV), new RegExp(String(status)));
      assert.deepEqual(rejections, []);
      mock.restoreAll();
    }
  });

  it('retries when a 200 is not the app’s answer', async () => {
    // INBOUND_URL pointing at a login page or a proxy's error page answers
    // 200 too. Reading that as accepted would lose the message.
    for (const body of ['ok', '<html>Sign in</html>', '{}', '{"action":"maybe"}', 'null']) {
      stubFetch(() => new Response(body));
      const { message, rejections } = fakeMessage('raw message');
      await assert.rejects(handleEmail(message, ENV), /does not understand/, body);
      assert.deepEqual(rejections, []);
    }
  });
});
