/**
 * Test-only stub for `react-native` (and a couple of native-only modules
 * the components touch). Loaded as the first thing in each component
 * test via `require()` so the React Native package — which can't be
 * loaded under plain Node — is replaced before the component's own
 * import chain resolves it.
 *
 * The stubs are minimal but real React components: react-test-renderer
 * sees them as host elements and we can introspect props off the tree.
 */

/* eslint-disable no-undef */
const Module = require('module');
const path = require('path');
const React = require('react');

const STUB_DIR = __dirname;
const RN_STUB = path.join(STUB_DIR, '_rn-stub.cjs');
const ICON_STUB = path.join(STUB_DIR, '_icons-stub.cjs');
const SAFE_AREA_STUB = path.join(STUB_DIR, '_safe-area-stub.cjs');
const SECURE_STORE_STUB = path.join(STUB_DIR, '_secure-store-stub.cjs');
const REANIMATED_STUB = path.join(STUB_DIR, '_reanimated-stub.cjs');

const REPLACEMENTS = new Map([
  ['react-native', RN_STUB],
  ['lucide-react-native', ICON_STUB],
  ['react-native-safe-area-context', SAFE_AREA_STUB],
  ['expo-secure-store', SECURE_STORE_STUB],
  ['react-native-reanimated', REANIMATED_STUB],
]);

// Components import icons from lib/icons.ts (per-icon deep imports, see
// that file). Stub the module itself, however it's addressed, so every
// named icon still renders as an <rn-icon name="..."> host element.
const ICONS_MODULE = path.resolve(STUB_DIR, '../../lib/icons.ts');

const origResolve = Module._resolveFilename;
Module._resolveFilename = function patched(request, parent, ...rest) {
  const target = REPLACEMENTS.get(request);
  if (target) return target;
  if (request === '@/lib/icons') return ICON_STUB;
  const resolved = origResolve.call(this, request, parent, ...rest);
  return resolved === ICONS_MODULE ? ICON_STUB : resolved;
};

// Sanity: make sure React is reachable under the stubs so component
// tests don't need to import it themselves before the stubs run.
module.exports = { React };
