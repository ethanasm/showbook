/**
 * E2E builds stack two manifest mods (GWP-ASan off + the 10.0.2.2 cleartext
 * exception). This pins that composing them keeps both attributes; the e2e
 * APK is the build that hit the GWP-ASan crash (run 48670679266). Separate
 * file from gwp-asan-config.test.ts because EXPO_PUBLIC_E2E_MODE is read
 * once at module scope, and each node:test file gets its own process.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ExpoConfig } from 'expo/config';

process.env.EXPO_PUBLIC_E2E_MODE = '1';

type ManifestApplication = { $: Record<string, string> };
type ModConfig = ExpoConfig & {
  modResults: { manifest: { $: Record<string, string>; application?: ManifestApplication[] } };
  modRequest: Record<string, unknown>;
};
type ModFn = (cfg: ModConfig) => Promise<ModConfig>;

describe('GWP-ASan manifest mod (e2e build)', () => {
  it('sets both gwpAsanMode="never" and usesCleartextTraffic="true"', async () => {
    const appConfig: ExpoConfig = (await import('../../app.config.js')).default;
    const mod = (appConfig as { mods?: { android?: { manifest?: ModFn } } }).mods?.android?.manifest;
    assert.ok(mod, 'app.config.ts should register an Android manifest mod');
    const result = await mod({
      ...appConfig,
      modResults: { manifest: { $: {}, application: [{ $: {} }] } },
      modRequest: { platform: 'android', modName: 'manifest', introspect: false },
    });
    const app = result.modResults.manifest.application?.[0];
    assert.equal(app?.$['android:gwpAsanMode'], 'never');
    assert.equal(app?.$['android:usesCleartextTraffic'], 'true');
  });
});
