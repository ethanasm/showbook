/**
 * Pins `android:gwpAsanMode="never"` on the <application> element of every
 * Android build. Without it, Android 14+ samples frees with GWP-ASan, whose
 * frame-pointer backtrace recorder SIGSEGVs when the sampled free() ran on a
 * Hermes fiber stack (`hoost_make_fcontext`): facebook/hermes#2225, seen at
 * cold launch in mobile e2e run 48670679266. See the `withGwpAsanDisabled`
 * comment in app.config.ts for the reasoning and when to revisit.
 *
 * The mod is run for real: `withAndroidManifest` registers an async mod on
 * `config.mods.android.manifest`, which this test calls with a minimal
 * manifest standing in for prebuild's parsed AndroidManifest.xml.
 *
 * EXPO_PUBLIC_E2E_MODE is read at module scope, so it's left unset here (the
 * store-build shape). Each node:test file runs in its own process.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ExpoConfig } from 'expo/config';

delete process.env.EXPO_PUBLIC_E2E_MODE;

type ManifestApplication = { $: Record<string, string> };
type ModConfig = ExpoConfig & {
  modResults: { manifest: { $: Record<string, string>; application?: ManifestApplication[] } };
  modRequest: Record<string, unknown>;
};
type ModFn = (cfg: ModConfig) => Promise<ModConfig>;

const configPromise: Promise<ExpoConfig> = import('../../app.config.js').then(
  (m) => m.default,
);

async function runManifestMod(application: ManifestApplication | undefined): Promise<ModConfig> {
  const appConfig = await configPromise;
  const mod = (appConfig as { mods?: { android?: { manifest?: ModFn } } }).mods?.android?.manifest;
  assert.ok(mod, 'app.config.ts should register an Android manifest mod');
  return mod({
    ...appConfig,
    modResults: {
      manifest: {
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
        application: application ? [application] : undefined,
      },
    },
    modRequest: { platform: 'android', modName: 'manifest', introspect: false },
  });
}

describe('GWP-ASan manifest mod', () => {
  it('sets android:gwpAsanMode="never" on <application> in a store build', async () => {
    const result = await runManifestMod({ $: { 'android:name': '.MainApplication' } });
    const app = result.modResults.manifest.application?.[0];
    assert.equal(app?.$['android:gwpAsanMode'], 'never');
    assert.equal(app?.$['android:name'], '.MainApplication', 'other attributes are kept');
  });

  it('does not add the e2e-only cleartext exception to a store build', async () => {
    const result = await runManifestMod({ $: {} });
    assert.equal(result.modResults.manifest.application?.[0]?.$['android:usesCleartextTraffic'], undefined);
  });

  it('tolerates a manifest with no <application> element', async () => {
    const result = await runManifestMod(undefined);
    assert.equal(result.modResults.manifest.application, undefined);
  });
});
