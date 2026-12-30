import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Routes an account can use without a subscription, each with the reason. */
const OPEN: Record<string, string> = {
  'account/export': 'your data is yours to take',
  'gmail/callback': 'only returns a token to the page; the scan is locked',
  'oauth/authorize': 'connecting an assistant; every tool it calls is locked',
  'telemetry/show-tab': 'a view counter',
  'telemetry/songs-view': 'a view counter',
  'trpc/[trpc]': 'locked per procedure in enforceAuth',
  'auth/[...nextauth]': 'signing in',
};

describe('the paywall on the plain API routes', () => {
  it('covers every route that reads the session, except the open ones', () => {
    const api = join(__dirname, '../../app/api');
    const unlocked = readdirSync(api, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('route.ts') && !file.startsWith('test/'))
      .filter((file) => {
        const source = readFileSync(join(api, file), 'utf8');
        const readsSession = /@\/auth['"]|identifyConnecting|request-user|resolveRequestUser/.test(source);
        const gated = /subscriptionRefusal\(|canUseApp\(|userHasFeature\(|identifyConnecting\(/.test(source);
        return readsSession && !gated;
      })
      .map((file) => file.replace(/\/route\.ts$/, ''));
    assert.deepEqual(unlocked.sort(), Object.keys(OPEN).sort());
  });
});
