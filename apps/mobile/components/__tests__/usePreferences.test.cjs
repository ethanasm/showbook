/**
 * Two quick changes in Settings: sent in order, and never as someone else who
 * signs in while the first is still on its way.
 */

require('./_setup-rn-mocks.cjs');

const { afterEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const React = require('react');
const TestRenderer = require('react-test-renderer');

const sent = [];
let account = 'ana';
let onSend = async () => undefined;

function stub(file, exports) {
  const id = require.resolve(file);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
const preferences = { compactMode: false, emailNotifications: true, setlistSpoilers: 'style_default' };
stub('../../lib/auth.ts', { useAuth: () => ({ token: 'a-token' }) });
stub('../../lib/feedback.ts', { useFeedback: () => ({ showToast: () => undefined }) });
stub('../../lib/trpc.ts', {
  trpc: {
    useUtils: () => ({
      preferences: { get: { setData: () => undefined, invalidate: async () => undefined } },
      client: {
        preferences: {
          update: {
            mutate: async (patch) => {
              sent.push([account, Object.keys(patch)[0]]);
              await onSend();
            },
          },
        },
      },
    }),
    preferences: { get: { useQuery: () => ({ data: { preferences } }) } },
  },
});

const { __setSQLiteModuleForTest, clearCacheOnSignOut, deleteCacheDatabase, getCacheOutbox, setCacheUser } =
  require('../../lib/cache/db.ts');
const { usePreferences } = require('../settings/usePreferences.ts');

const files = new Map();
function mount() {
  __setSQLiteModuleForTest({
    openDatabaseAsync: async (name) => {
      if (!files.has(name)) files.set(name, new DatabaseSync(':memory:'));
      const db = files.get(name);
      return {
        execAsync: async (sql) => db.exec(sql),
        runAsync: async (sql, params) => db.prepare(sql).run(...(params ?? [])),
        getFirstAsync: async (sql, params) => db.prepare(sql).get(...(params ?? [])) ?? null,
        getAllAsync: async (sql, params) => db.prepare(sql).all(...(params ?? [])),
      };
    },
    deleteDatabaseAsync: async (name) => void files.delete(name),
  });
  setCacheUser('ana');
  let hook;
  const Screen = () => {
    hook = usePreferences();
    return null;
  };
  TestRenderer.act(() => {
    TestRenderer.create(React.createElement(Screen));
  });
  return hook;
}

describe('usePreferences', () => {
  afterEach(async () => {
    sent.length = 0;
    account = 'ana';
    await deleteCacheDatabase();
    __setSQLiteModuleForTest(null);
  });

  it('sends two quick changes one at a time, in order', async () => {
    let busy = 0;
    onSend = async () => {
      busy += 1;
      assert.equal(busy, 1);
      await new Promise((r) => setTimeout(r, 5));
      busy -= 1;
    };
    const { update } = mount();
    await Promise.all([update({ compactMode: true }), update({ emailNotifications: false })]);
    assert.deepEqual(sent, [['ana', 'compactMode'], ['ana', 'emailNotifications']]);
  });

  it('keeps the second change for its owner when someone else signs in', async () => {
    let answer;
    const answered = new Promise((r) => (answer = r));
    let started;
    const sending = new Promise((r) => (started = r));
    onSend = () => {
      started();
      return answered;
    };
    const { update } = mount();
    const saving = Promise.all([update({ compactMode: true }), update({ emailNotifications: false })]);
    await sending;
    await clearCacheOnSignOut('ana');
    account = 'ben';
    setCacheUser('ben');
    answer();
    await saving;
    assert.deepEqual(sent, [['ana', 'compactMode']]);
    assert.deepEqual(await getCacheOutbox().list(), []);
    setCacheUser('ana');
    assert.deepEqual((await getCacheOutbox().list()).map((w) => w.payload), [{ emailNotifications: false }]);
  });
});
