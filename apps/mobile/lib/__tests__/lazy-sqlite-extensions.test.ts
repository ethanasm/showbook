import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';

const require = createRequire(__filename);
const babel = require('@babel/core') as {
  transformFileSync(file: string, options: object): { code: string };
};

const mobileRoot = path.resolve(__dirname, '../..');

test('importing expo-sqlite does not read bundledExtensions', () => {
  const file = path.join(
    path.dirname(require.resolve('expo-sqlite/package.json')),
    'build/SQLiteDatabase.js',
  );
  // The app's own Babel config, as Metro uses it.
  const { code } = babel.transformFileSync(file, {
    configFile: path.join(mobileRoot, 'babel.config.js'),
    babelrc: false,
    cwd: mobileRoot,
    caller: { name: 'metro', platform: 'ios', bundler: 'metro' },
  });

  let reads = 0;
  const native = {
    defaultDatabaseDirectory: '/db',
    get bundledExtensions() {
      reads += 1;
      return { 'sqlite-vec': { libPath: '/vec', entryPoint: 'init' } };
    },
  };
  const exported: { bundledExtensions?: Record<string, unknown>; defaultDatabaseDirectory?: string } = {};
  const load = (name: string) =>
    name === './ExpoSQLite'
      ? { __esModule: true, default: native }
      : name.startsWith('@babel/runtime')
        ? require(name)
        : new Proxy({ __esModule: true }, { get: (t, k) => (k in t ? true : class {}) });
  new Function('require', 'exports', 'module', code)(load, exported, { exports: exported });

  assert.equal(exported.defaultDatabaseDirectory, '/db');
  assert.equal(reads, 0);
  assert.deepEqual(exported.bundledExtensions?.['sqlite-vec'], { libPath: '/vec', entryPoint: 'init' });
  assert.equal(reads, 1);
});
