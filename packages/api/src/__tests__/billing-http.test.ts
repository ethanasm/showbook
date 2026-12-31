import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { BillingProviderError, isSignedBy, requestJson } from '../billing/http';
import { deleteCustomer } from '../billing/revenuecat';
import { createPortal, __resetStripeCacheForTests } from '../billing/stripe';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('isSignedBy', () => {
  const now = new Date('2026-12-30T12:00:00Z');
  const t = now.getTime() / 1000;
  const body = Buffer.from('{"a":1}');
  const sign = (at: number, secret = 's') =>
    createHmac('sha256', secret).update(`${at}.`).update(body).digest('hex');

  it('takes only a fresh signature over this body with this secret', () => {
    assert.ok(isSignedBy('s', `t=${t},v1=${sign(t)}`, body, now));
    // While a secret is being replaced, both signatures are sent.
    assert.ok(isSignedBy('s', `t=${t}, v1=${sign(t, 'old')}, v1=${sign(t)}`, body, now));
    for (const bad of [
      null,
      '',
      `t=${t}`,
      `v1=${sign(t)}`,
      `t=${t},v1=zz`,
      `t=${t},v0=${sign(t)}`,
      `t=${t},v1=${sign(t, 'other')}`,
      `t=${t - 301},v1=${sign(t - 301)}`,
      `t=${t + 301},v1=${sign(t + 301)}`,
    ]) {
      assert.equal(isSignedBy('s', bad, body, now), false, String(bad));
    }
    assert.equal(isSignedBy('s', `t=${t},v1=${sign(t)}`, Buffer.from('{"a":2}'), now), false);
  });
});

describe('requestJson', () => {
  it('tries a dropped connection once more, and keeps the message out of errors', async () => {
    let tries = 0;
    globalThis.fetch = (async () => {
      tries += 1;
      if (tries === 1) throw new TypeError('fetch failed');
      return Response.json(
        { error: { code: 'resource_missing', param: 'customer', message: 'key rk_test_abc' } },
        { status: 400 },
      );
    }) as typeof fetch;
    await assert.rejects(requestJson('stripe', 'https://x.test', {}), (err: unknown) => {
      assert.ok(err instanceof BillingProviderError);
      assert.deepEqual([err.status, err.code, err.param], [400, 'resource_missing', 'customer']);
      assert.doesNotMatch(err.message, /rk_test/);
      return true;
    });
    assert.equal(tries, 2);
    globalThis.fetch = (async () => {
      throw new Error('a bug');
    }) as typeof fetch;
    await assert.rejects(requestJson('stripe', 'https://x.test', {}), /a bug/);
  });
});

describe('small answers', () => {
  it('counts a customer RevenueCat never had as deleted', async () => {
    globalThis.fetch = (async () => Response.json({ code: 7259 }, { status: 404 })) as typeof fetch;
    await deleteCustomer('k', 'u');
    globalThis.fetch = (async () => new Response('oops', { status: 500 })) as typeof fetch;
    await assert.rejects(deleteCustomer('k', 'u'), /revenuecat answered 500/);
  });

  it("uses this app's own billing page settings", async () => {
    __resetStripeCacheForTests();
    const sent: string[] = [];
    const posted: string[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      if (init.method === 'GET') {
        return Response.json({
          data: [
            { id: 'bpc_vpt', metadata: { app: 'vpt' } },
            { id: 'bpc_showbook', metadata: { app: 'showbook' } },
          ],
        });
      }
      posted.push(new URL(url).pathname);
      sent.push(String(init.body));
      return Response.json({ id: 'bpc_showbook', url: 'https://billing.test' });
    }) as typeof fetch;
    assert.equal(await createPortal('k', 'cus_1', '/subscribe'), 'https://billing.test');
    // The settings are sent again, so a change to them reaches Stripe.
    assert.equal(posted[0], '/v1/billing_portal/configurations/bpc_showbook');
    assert.equal(new URLSearchParams(sent[0]).get('features[invoice_history][enabled]'), 'false');
    assert.equal(new URLSearchParams(sent[0]).get('features[browser_binding][enabled]'), 'false');
    assert.equal(new URLSearchParams(sent[1]).get('configuration'), 'bpc_showbook');
  });
});
