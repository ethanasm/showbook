/**
 * CacheBridge at launch: a signed-out start leaves nothing of the last
 * account, a signed-in start keeps its saved queries.
 */

require('./_setup-rn-mocks.cjs');

const { afterEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const React = require('react');
const TestRenderer = require('react-test-renderer');
const { QueryClient, QueryClientProvider, useQuery } = require('@tanstack/react-query');

require('react-native').AppState = {
  currentState: 'active',
  addEventListener: () => ({ remove: () => undefined }),
};

const auth = { isLoading: true, user: null };
const authPath = require.resolve('../../lib/auth.ts');
require.cache[authPath] = {
  id: authPath,
  filename: authPath,
  loaded: true,
  exports: { useAuth: () => ({ ...auth }) },
};

const { __setSQLiteModuleForTest, deleteCacheDatabase, openCacheDatabase } = require('../../lib/cache/db.ts');
const { CacheBridge } = require('../../lib/cache/CacheBridge.tsx');

const KEY = ['mobile', 'shows.list'];
const settle = (ms = 30) =>
  TestRenderer.act(async () => new Promise((r) => setTimeout(r, ms)));

async function launch(user, { diskMs = 0, thenSignIn } = {}) {
  const raw = new DatabaseSync(':memory:');
  __setSQLiteModuleForTest({
    openDatabaseAsync: async () => ({
      execAsync: async (sql) => raw.exec(sql),
      runAsync: async (sql, params) => raw.prepare(sql).run(...(params ?? [])),
      getFirstAsync: async (sql, params) => raw.prepare(sql).get(...(params ?? [])) ?? null,
      getAllAsync: async (sql, params) => {
        const rows = raw.prepare(sql).all(...(params ?? []));
        await new Promise((r) => setTimeout(r, diskMs));
        return rows;
      },
    }),
    deleteDatabaseAsync: async () => undefined,
  });
  await openCacheDatabase();
  raw.prepare('INSERT INTO query_cache VALUES (?, ?, 1)').run(JSON.stringify(KEY), '["old"]');
  raw.exec("INSERT INTO pending_writes (id, mutation, payload, created_at) VALUES ('p', 'shows.setNotes', '{}', 1)");

  Object.assign(auth, { isLoading: true, user: null });
  const qc = new QueryClient();
  const seen = [];
  const Screen = () => {
    seen.push(useQuery({ queryKey: KEY, queryFn: () => new Promise(() => {}) }).data);
    return null;
  };
  const tree = () =>
    React.createElement(
      QueryClientProvider,
      { client: qc },
      React.createElement(CacheBridge, null, auth.user && React.createElement(Screen)),
    );
  let renderer;
  TestRenderer.act(() => {
    renderer = TestRenderer.create(tree());
  });
  await settle();
  Object.assign(auth, { isLoading: false, user });
  TestRenderer.act(() => renderer.update(tree()));
  if (thenSignIn) {
    auth.user = thenSignIn;
    TestRenderer.act(() => renderer.update(tree()));
  }
  await settle(diskMs + 30);
  const result = {
    memory: qc.getQueryData(KEY),
    sawOld: seen.some((d) => d?.includes('old')),
    unsent: raw.prepare('SELECT count(*) AS n FROM pending_writes').get().n,
    rows: raw.prepare('SELECT count(*) AS n FROM query_cache').get().n,
  };
  TestRenderer.act(() => renderer.unmount());
  qc.clear();
  return result;
}

const EMPTY = { memory: undefined, sawOld: false, unsent: 1, rows: 0 };

describe('CacheBridge', () => {
  afterEach(async () => {
    await deleteCacheDatabase();
    __setSQLiteModuleForTest(null);
  });

  it('drops what an unfinished sign-out left behind', async () => {
    assert.deepEqual(await launch(null), EMPTY);
  });

  it('shows none of it to someone who signs in at once', async () => {
    assert.deepEqual(await launch(null, { diskMs: 60, thenSignIn: { id: 'ben' } }), EMPTY);
  });

  it('keeps the saved queries of whoever is still signed in', async () => {
    assert.deepEqual(await launch({ id: 'ana' }), {
      memory: ['old'],
      sawOld: true,
      unsent: 1,
      rows: 1,
    });
  });
});
