/**
 * Makes expo-sqlite read `bundledExtensions` on demand instead of when it is
 * imported. On iOS the native getter calls `Bundle(identifier:)`, which loads
 * the Info.plist of every framework on the JavaScript thread and froze the
 * start for seconds. The app loads no SQLite extension.
 *
 * Not a pnpm patch: scripts/mobile-production-guard.sh counts anything in
 * patches/ as a native change, and this is JavaScript only.
 */
module.exports = function lazySqliteExtensions({ types: t, template }) {
  const lazy = template.expression(
    `({ get 'sqlite-vec'() { return ExpoSQLite.bundledExtensions['sqlite-vec']; } })`,
    { placeholderPattern: false },
  );
  return {
    name: 'lazy-sqlite-extensions',
    visitor: {
      VariableDeclarator(path) {
        const { id, init } = path.node;
        if (!t.isIdentifier(id, { name: 'bundledExtensions' })) return;
        if (t.matchesPattern(init, 'ExpoSQLite.bundledExtensions')) path.node.init = lazy();
      },
    },
  };
};
