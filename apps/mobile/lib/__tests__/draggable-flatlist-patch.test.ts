/**
 * react-native-draggable-flatlist 4.0.3 calls `InteractionManager` whenever
 * its rows change. React Native 0.88 removed that export, so the unpatched
 * library throws on iOS and Android as soon as a lineup or setlist row is
 * added. react-native-web still has it, so the web tests can't catch this.
 * patches/react-native-draggable-flatlist@4.0.3.patch drops the call; this
 * fails if a reinstall or version bump loses the patch.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const pkgPath = require.resolve('react-native-draggable-flatlist/package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, string>;

// Metro resolves the `react-native` field on iOS and Android and `module` on web.
for (const field of ['react-native', 'module']) {
  describe(`react-native-draggable-flatlist (${field} entry)`, () => {
    it('does not use the removed InteractionManager', () => {
      const root = join(dirname(pkgPath), dirname(pkg[field]!));
      const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) =>
        /\.(js|tsx?)$/.test(f),
      );
      assert.ok(files.length > 0, `no source files under ${root}`);
      const users = files.filter((f) =>
        /import[^;]*\bInteractionManager\b|\bInteractionManager\./.test(readFileSync(join(root, f), 'utf8')),
      );
      assert.deepEqual(users, []);
    });
  });
}
