/**
 * The texts iOS shows when the app asks for access. Expo's plugins write a
 * vague default ("Allow Showbook to access your location") for anything the
 * config leaves out, also for access the app never asks for, and App Review
 * can reject those. This resolves the config the way a build does, so a new
 * library's default text shows up here.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

type Introspected = {
  _internal: { modResults: { ios: { infoPlist: Record<string, unknown> } } };
};

describe('iOS permission texts', () => {
  it('covers exactly what the app asks for, with no default text', () => {
    const json = execFileSync(
      process.execPath,
      ['node_modules/expo/bin/cli', 'config', '--type', 'introspect', '--json'],
      {
        cwd: fileURLToPath(new URL('../..', import.meta.url)),
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    const plist = (JSON.parse(json) as Introspected)._internal.modResults.ios.infoPlist;
    const keys = Object.keys(plist).filter((key) => /Usage(Description|DescriptionDictionary)$/.test(key));

    assert.deepEqual(keys.sort(), [
      'NSCameraUsageDescription',
      // expo-dev-client adds this one; it strips it from release builds.
      'NSLocalNetworkUsageDescription',
      'NSLocationWhenInUseUsageDescription',
      'NSMicrophoneUsageDescription',
      'NSPhotoLibraryUsageDescription',
    ]);
    for (const key of keys) assert.doesNotMatch(String(plist[key]), /^Allow \$\(PRODUCT_NAME\)/, key);
  });
});
