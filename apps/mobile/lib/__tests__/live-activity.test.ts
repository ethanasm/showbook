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
  return { session: createLiveSession(native, store), ios, calls, kept, native, again: () => createLiveSession(native, store) };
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

test('a choice that cannot be read hides', async () => {
  const { kept, again } = phone();
  Object.defineProperty(kept, 'showbook.live.hidden', { get: () => { throw new Error('locked'); } });
  const session = again();
  await session.load();
  assert.equal(session.now().hidden, true);
});

test('signing out tries twice, and forgets the person either way', async () => {
  for (const failures of [1, 2]) {
    const { session, ios, kept, native } = phone();
    await session.sync(plan('a'));
    let left = failures;
    const end = native.end;
    native.end = async () => {
      if (left-- > 0) throw new Error('busy');
      await end();
    };
    const leaving = session.leave();
    if (failures === 1) await leaving;
    else await assert.rejects(leaving);
    assert.equal(ios.on, failures === 2);
    assert.deepEqual([kept, session.now()], [{}, { state: 'none', plan: null, hidden: false }]);
  }
});

test('only "Open tickets" goes on to the seller', () => {
  const button = (words: string) => liveLinks({ showId: 'a', staleAt: null, plan: { button: words } } as unknown as LiveActivityPlan);
  assert.deepEqual(button('Open tickets'), { open: 'showbook:///show/a', button: 'showbook:///show/a?tickets=1' });
  for (const words of ['Open show', 'Unlock Showbook']) assert.equal(button(words).button, 'showbook:///show/a');
});

test('sign-out finishes before the next account starts on the same lock screen', async () => {
  const { session, calls, ios, kept } = phone();
  await session.setHidden(true);
  await session.sync(plan('first', 'Show tonight'));
  // Check the signed-out boundary itself. Starting the next show would
  // also dismiss an old card and could hide a sign-out regression.
  const signedOut: boolean[] = [];
  session.subscribe(() => {
    if (session.now().state === 'none') signedOut.push(ios.on);
  });

  // Sign-in can finish before the native dismissal has answered.
  const leaving = session.leave();
  const next = plan('second', 'Late show');
  await Promise.all([leaving, session.sync(next)]);
  assert.ok(signedOut.length > 0);
  assert.ok(signedOut.every((running) => !running));
  assert.deepEqual(calls, ['start Show tonight first 1000', 'end', 'start Late show second 1000']);
  assert.deepEqual(session.now(), { state: 'on', plan: next, hidden: false });
  assert.deepEqual(Object.values(kept), ['second']);
});
