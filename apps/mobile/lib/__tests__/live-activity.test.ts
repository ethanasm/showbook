import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LiveActivityPlan } from '@showbook/shared';
import type { LiveActivityNative } from '../live-activity/native-types';
import { createLiveSession, liveLinks } from '../live-activity/session';

const plan = (showId: string, title = 'Golden Hour'): LiveActivityPlan =>
  ({ showId, staleAt: 1_000, plan: { title } }) as unknown as LiveActivityPlan;

function phone({ allowed = true, kept = {} as Record<string, string> } = {}) {
  const calls: string[] = [];
  const ios = { allowed, on: false, hold: Promise.resolve() as Promise<void> };
  const native: LiveActivityNative = {
    running: () => ios.on,
    async show(shown, links, staleAt) {
      await ios.hold;
      if (!ios.allowed) return 'off';
      calls.push(`${ios.on ? 'update' : 'start'} ${shown.title} ${links.open.split('/').pop()} ${staleAt}`);
      ios.on = true;
      return 'on';
    },
    async end() {
      calls.push('end');
      ios.on = false;
    },
  };
  const store = {
    getItemAsync: async (key: string) => kept[key] ?? null,
    setItemAsync: async (key: string, value: string) => void (kept[key] = value),
    deleteItemAsync: async (key: string) => void delete kept[key],
  };
  return { session: createLiveSession(native, store), ios, calls, kept, again: () => createLiveSession(native, store) };
}

test('starts once, updates only what changed, and ends with the show', async () => {
  const { session, calls } = phone();
  await session.sync(plan('a'));
  await session.sync(plan('a'));
  await session.sync(plan('a', 'Golden Hour, moved'));
  assert.equal(session.now().state, 'on');
  await session.sync(null);
  assert.deepEqual(calls, ['start Golden Hour a 1000', 'update Golden Hour, moved a 1000', 'end']);
  assert.deepEqual([session.now().state, session.now().plan], ['none', null]);
});

test('goes on with the one that is there after the app was closed', async () => {
  const first = phone();
  await first.session.sync(plan('a'));
  const reopened = first.again();
  await reopened.sync(plan('a'));
  assert.deepEqual(first.calls, ['start Golden Hour a 1000', 'update Golden Hour a 1000']);
});

test('one the person took away stays away until they ask for it', async () => {
  const { session, ios, calls } = phone();
  await session.sync(plan('a'));
  ios.on = false;
  await session.sync(plan('a'));
  await session.sync(plan('a', 'Changed'));
  assert.equal(session.now().state, 'closed');
  assert.equal(calls.length, 1);
  await session.again();
  assert.equal(session.now().state, 'on');
  assert.equal(calls.at(-1), 'start Changed a 1000');
});

test('one that ended by a wrong time comes back once the time is corrected', async () => {
  const { session, calls } = phone();
  await session.sync(plan('a'));
  await session.sync(null);
  await session.sync(plan('a'));
  assert.deepEqual([session.now().state, calls.length], ['on', 3]);
});

test("the next show starts its own, and not in the last one's place", async () => {
  const { session, calls } = phone();
  await session.sync(plan('a'));
  await session.sync(plan('b', 'Late Show'));
  assert.deepEqual(calls, ['start Golden Hour a 1000', 'end', 'start Late Show b 1000']);
});

test('says so while they are off in Settings, and starts when they are on again', async () => {
  const { session, ios } = phone({ allowed: false });
  await session.sync(plan('a'));
  assert.equal(session.now().state, 'off');
  ios.allowed = true;
  await session.sync(plan('a'));
  assert.equal(session.now().state, 'on');
});

test('signing out while one is starting leaves nothing behind', async () => {
  const { session, ios, kept } = phone();
  let go = () => {};
  ios.hold = new Promise((resolve) => (go = resolve));
  await session.setHidden(true);
  const starting = session.sync(plan('a'));
  const left = session.leave();
  go();
  await Promise.all([starting, left]);
  assert.equal(ios.on, false);
  assert.deepEqual(kept, {});
  assert.deepEqual([session.now().state, session.now().hidden], ['none', false]);
});

test('a start that failed can be tried again', async () => {
  const { session, ios } = phone();
  ios.hold = Promise.reject(new Error('not in the foreground'));
  await assert.rejects(session.sync(plan('a')));
  ios.hold = Promise.resolve();
  await session.sync(plan('a'));
  assert.equal(session.now().state, 'on');
});

test('hiding is remembered on the phone', async () => {
  const first = phone();
  await first.session.load();
  assert.equal(first.session.now().hidden, false);
  await first.session.setHidden(true);
  const reopened = first.again();
  await reopened.load();
  assert.equal(reopened.now().hidden, true);
});

test('both links stay in the app', () => {
  assert.deepEqual(liveLinks('a'), { open: 'showbook:///show/a', button: 'showbook:///show/a?tickets=1' });
});
