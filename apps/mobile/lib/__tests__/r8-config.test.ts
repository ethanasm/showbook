/**
 * Pins R8 off for Android release builds. SDK 58's prebuild template sets
 * `android.enableMinifyInReleaseBuilds=true`; `withR8Disabled` in
 * app.config.ts must override the template's value in place, because a
 * second copy of the key would leave the result to Gradle's file order.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import appConfig from '../../app.config.js';

type Property = { type: 'property'; key: string; value: string };
type ModConfig = { modResults: Property[]; modRequest: Record<string, unknown> };
type ModFn = (cfg: ModConfig) => Promise<ModConfig>;

const KEY = 'android.enableMinifyInReleaseBuilds';

async function runGradlePropertiesMod(modResults: Property[]): Promise<Property[]> {
  const mod = (appConfig as { mods?: { android?: { gradleProperties?: ModFn } } }).mods?.android
    ?.gradleProperties;
  assert.ok(mod, 'app.config.ts should register a gradle.properties mod');
  const result = await mod({
    ...appConfig,
    modResults,
    modRequest: { platform: 'android', modName: 'gradleProperties', introspect: false },
  });
  return result.modResults.filter((item) => item.key === KEY);
}

describe('R8 gradle.properties mod', () => {
  it("replaces the template's enabled value", async () => {
    const props = await runGradlePropertiesMod([{ type: 'property', key: KEY, value: 'true' }]);
    assert.deepEqual(props, [{ type: 'property', key: KEY, value: 'false' }]);
  });

  it('adds the property when the template has none', async () => {
    const props = await runGradlePropertiesMod([]);
    assert.deepEqual(props, [{ type: 'property', key: KEY, value: 'false' }]);
  });
});
