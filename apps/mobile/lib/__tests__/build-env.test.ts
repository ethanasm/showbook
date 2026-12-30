/**
 * Store builds take their public env from eas.json; over-the-air updates take
 * it from mobile-deploy.yml, because `eas update` doesn't read eas.json. If the
 * two drift, an update silently swaps the installed app's Google client IDs.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const eas = JSON.parse(
  readFileSync(new URL('../../eas.json', import.meta.url), 'utf8'),
) as { build: { preview: { env: Record<string, string> } } };
const workflow = readFileSync(
  new URL('../../../../.github/workflows/mobile-deploy.yml', import.meta.url),
  'utf8',
);

describe('public build env', () => {
  for (const name of [
    'EXPO_PUBLIC_API_URL',
    'EXPO_PUBLIC_GOOGLE_OAUTH_CLIENT_ID_IOS',
    'EXPO_PUBLIC_GOOGLE_OAUTH_CLIENT_ID_ANDROID',
    'EXPO_PUBLIC_GOOGLE_OAUTH_CLIENT_ID_WEB',
  ]) {
    it(`${name} is the same for store builds and updates`, () => {
      const inWorkflow = [...workflow.matchAll(new RegExp(`^\\s*${name}: (\\S+)$`, 'gm'))].map(
        (m) => m[1],
      );
      assert.ok(inWorkflow.length > 0, `${name} is missing from mobile-deploy.yml`);
      for (const value of inWorkflow) assert.equal(value, eas.build.preview.env[name]);
    });
  }
});
