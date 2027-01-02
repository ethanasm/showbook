import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canOpen, pathFrom } from '../push/links';
import type { PushNative } from '../push/native-types';
import { forgetPhone, installationId, registerPhone } from '../push/session';

const SHOW = '/show/0b6f4c9e-4a57-4a0e-9a51-1f0e7f0c2f11';

function phone(permission: 'granted' | 'denied' | 'undetermined', answer = true) {
  const did: string[] = [];
  const native: PushNative = {
    permission: async () => permission,
    ask: async () => (did.push('ask'), answer),
    address: async () => 'aa'.repeat(32),
    sandbox: async () => true,
    onAddress: () => () => undefined,
    onOpened: () => () => undefined,
    forget: async () => void did.push('forget'),
  };
  const sent: (string | null)[] = [];
  return { native, did, sent, api: { register: async (input: { token: string | null }) => void sent.push(input.token) } };
}

test('a phone keeps one installation id', async () => {
  const kept = new Map<string, string>();
  const store = {
    getItemAsync: async (key: string) => kept.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => void kept.set(key, value),
  };
  let made = 0;
  const first = await installationId(store, () => `id-${++made}`);
  assert.equal(await installationId(store, () => `id-${++made}`), first);
});

test('a phone that already agreed is registered once, with its address', async () => {
  const { native, api, did, sent } = phone('granted');
  assert.equal(await registerPhone(native, api, 'id'), 'on');
  assert.deepEqual([did, sent], [[], ['aa'.repeat(32)]]);
});

test('a phone that was never asked is asked after the server says yes', async () => {
  const yes = phone('undetermined');
  assert.equal(await registerPhone(yes.native, yes.api, 'id'), 'on');
  assert.deepEqual([yes.did, yes.sent], [['ask'], [null, 'aa'.repeat(32)]]);

  const no = phone('undetermined', false);
  assert.equal(await registerPhone(no.native, no.api, 'id'), 'denied');
  assert.deepEqual(no.sent, [null]);
});

test('turning notifications off in iOS Settings takes the address back', async () => {
  const { native, api, did, sent } = phone('denied');
  assert.equal(await registerPhone(native, api, 'id'), 'denied');
  assert.deepEqual([did, sent], [[], [null]]);
});

test('nobody is asked while the server has notifications off', async () => {
  const { native, did } = phone('undetermined');
  const off = { register: () => Promise.reject(Object.assign(new Error('Not available'), { data: { code: 'NOT_FOUND' } })) };
  assert.equal(await registerPhone(native, off, 'id'), 'off');
  assert.deepEqual(did, []);

  const broken = { register: () => Promise.reject(new Error('offline')) };
  await assert.rejects(registerPhone(native, broken, 'id'), /offline/);
});

test('nothing is registered for someone who signed out while Apple was answering', async () => {
  const { native, api, sent } = phone('granted');
  let here = true;
  const slow = { ...native, address: async () => ((here = false), 'aa'.repeat(32)) };
  assert.equal(await registerPhone(slow, api, 'id', () => here), 'left');
  assert.deepEqual(sent, []);
});

test('signing out tells the server with the old session, and works offline too', async () => {
  const { native, did } = phone('granted');
  const requests: [string, RequestInit][] = [];
  const args = { apiUrl: 'https://showbook.test/', token: 'old', installationId: 'id' };
  await forgetPhone(native, {
    ...args,
    fetchImpl: (async (url: string, init: RequestInit) => (requests.push([url, init]), new Response('{}'))) as typeof fetch,
  });
  assert.equal(requests[0]![0], 'https://showbook.test/api/trpc/push.revoke');
  assert.equal((requests[0]![1].headers as Record<string, string>).authorization, 'Bearer old');
  assert.deepEqual(JSON.parse(String(requests[0]![1].body)), { json: { installationId: 'id' } });

  await forgetPhone(native, { ...args, fetchImpl: () => Promise.reject(new Error('offline')) });
  assert.deepEqual(did, ['forget', 'forget']);
});

test('only a show, an alert or Discover opens from a notification', () => {
  for (const url of [SHOW, SHOW.replace('show', 'notice'), '/discover?tab=new']) assert.equal(pathFrom({ url }), url);
  for (const payload of [null, undefined, {}, { url: 3 }, { url: '/me' }, { url: '/discover' }, { url: '/discover?show=1' }, { url: `${SHOW}/../me` }, { url: `https://x.test${SHOW}` }]) {
    assert.equal(pathFrom(payload), null);
  }
});

test('a tapped notification waits for a signed-in screen', () => {
  assert.equal(canOpen(false, ['(auth)', 'signin']), false);
  assert.equal(canOpen(true, ['(auth)', 'first-run']), false);
  assert.equal(canOpen(true, []), false);
  assert.equal(canOpen(true, ['(tabs)']), true);
});

test('an address arriving after sign-out cannot replace the next account on the same phone', async () => {
  const { native, api, sent, did } = phone('granted');
  const second = phone('granted');
  const started = Promise.withResolvers<void>();
  const late = Promise.withResolvers<string>();
  const address = native.address;
  native.address = () => {
    started.resolve();
    return late.promise;
  };

  let signedIn = true;
  const pending = registerPhone(native, api, 'same-phone', () => signedIn);
  await started.promise;
  signedIn = false;
  await forgetPhone(native, {
    apiUrl: 'https://showbook.test', token: 'first', installationId: 'same-phone',
    fetchImpl: async () => { throw new Error('offline'); },
  });
  assert.deepEqual(did, ['forget']);
  native.address = address;
  assert.equal(await registerPhone(native, second.api, 'same-phone'), 'on');

  late.resolve('bb'.repeat(32));
  assert.equal(await pending, 'left');
  assert.deepEqual(sent, []);
  assert.deepEqual(second.sent, ['aa'.repeat(32)]);
});

test('a phone that loses permission clears the address without asking or reading it again', async () => {
  const { native, api, sent, did } = phone('granted');
  assert.equal(await registerPhone(native, api, 'phone'), 'on');
  native.permission = async () => 'denied';
  native.address = async () => assert.fail('no address lookup while disabled');
  assert.equal(await registerPhone(native, api, 'phone'), 'denied');
  assert.deepEqual(sent, ['aa'.repeat(32), null]);
  assert.deepEqual(did, []);
});
