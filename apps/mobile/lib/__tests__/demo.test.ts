import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_READ_ONLY_MESSAGE } from '@showbook/shared';
import { fetchDemoSession, isToastSilencedByDemo, noteDemoRefusal } from '../demo';
import { fetchSignInOptions } from '../signin-options';
import { runOptimisticMutation } from '../mutations/runMutation';
import type { Outbox } from '../cache/outbox';

const API = 'https://showbook.example/';
const reply = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
const refusal = Object.assign(new Error('demo'), { data: { demoReadOnly: true } });

const OFF = { demo: false, apple: false };

describe('sign-in options', () => {
  it('follow the server', async () => {
    const both = { demo: true, apple: true };
    assert.deepEqual(await fetchSignInOptions(API, reply(both)), both);
    assert.deepEqual(await fetchSignInOptions(API, reply({ demo: true })), { demo: true, apple: false });
    assert.deepEqual(await fetchSignInOptions(API, reply({}, 404)), OFF);
    assert.deepEqual(await fetchSignInOptions(API, reply(null)), OFF);
  });
  it('are off offline and with a bad API url', async () => {
    const offline = (async () => {
      throw new TypeError('Network request failed');
    }) as typeof fetch;
    assert.deepEqual(await fetchSignInOptions(API, offline), OFF);
    assert.deepEqual(await fetchSignInOptions('nope', offline), OFF);
  });
});

describe('fetchDemoSession', () => {
  it('posts to the demo endpoint and returns the session', async () => {
    const session = {
      token: 't',
      user: { id: 'showbook-demo', email: 'demo@showbook.invalid', name: 'Demo', image: null },
    };
    const calls: string[] = [];
    const got = await fetchDemoSession(API, (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method} ${url}`);
      return new Response(JSON.stringify(session));
    }) as typeof fetch);
    assert.deepEqual(got, session);
    assert.deepEqual(calls, ['POST https://showbook.example/api/auth/demo-token']);
  });
  it('reports a rate limit', async () => {
    await assert.rejects(fetchDemoSession(API, reply({}, 429)), /rate_limited/);
  });
});

describe('refused demo writes', () => {
  it('silence the screen toast for a moment, not the demo message', () => {
    assert.equal(noteDemoRefusal(new Error('offline'), 1_000), false);
    assert.equal(isToastSilencedByDemo('Queued', 1_000), false);
    assert.equal(noteDemoRefusal(refusal, 1_000), true);
    assert.equal(isToastSilencedByDemo('Queued', 1_100), true);
    assert.equal(isToastSilencedByDemo(DEMO_READ_ONLY_MESSAGE, 1_100), false);
    assert.equal(isToastSilencedByDemo('Queued', 3_000), false);
  });
  it('are not kept for replay', async () => {
    const dropped: string[] = [];
    const outbox = {
      enqueue: async () => ({ id: 'w1' }),
      list: async () => [],
      get: async () => null,
      drop: async (id: string) => void dropped.push(id),
      recordFailure: async () => assert.fail('kept a write that can never succeed'),
    } as unknown as Outbox;
    await assert.rejects(
      runOptimisticMutation({
        mutation: 'venues.follow',
        input: {},
        outbox,
        call: async () => {
          throw refusal;
        },
      }),
      /demo/,
    );
    assert.deepEqual(dropped, ['w1']);
  });
});
