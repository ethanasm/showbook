// Prints a hash of what goes into the native iOS app at $1: the Expo config
// and its plugins, and every autolinked package with its version. See
// ci-ios-native-changed.sh.
const { createRequire } = require('node:module');
const path = require('node:path');

const app = path.resolve(process.argv[2]);
const { createFingerprintAsync, SourceSkips } = createRequire(path.join(app, 'package.json'))('expo/fingerprint');

createFingerprintAsync(app, {
  platforms: ['ios'],
  silent: true,
  // npm scripts don't reach the app.
  sourceSkips: SourceSkips.PackageJsonScriptsAll,
}).then(
  ({ hash }) => console.log(hash),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
