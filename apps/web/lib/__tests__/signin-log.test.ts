/**
 * The two sign-in log lines, and the mark that keeps free and test accounts
 * off the money dashboard. Who gets it is tested with `signInMark` itself.
 */
import { before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

type Payload = Record<string, unknown>;
const LOGS: Payload[] = [];
const FREE = 'free-user';
const log = (payload: Payload) => LOGS.push(payload);

mock.module('@showbook/observability', {
  namedExports: { child: () => ({ info: log, warn: log, error: log }) },
});
mock.module('@showbook/db', { namedExports: { db: {} } });
mock.module('@showbook/api', {
  namedExports: { isRateLimited: () => false, restoreLimitsOfNewUser: async () => {} },
});
mock.module('@showbook/api/src/subscription', {
  namedExports: { signInMark: async (_db: unknown, id?: string) => (id === FREE ? { free: true } : {}) },
});
mock.module('@showbook/api/src/apple-auth', { namedExports: { appleConfig: () => null } });
mock.module('@showbook/api/src/apple-tokens', { namedExports: { saveAppleToken: async () => {} } });
mock.module('@showbook/api/src/limit-carryover', { namedExports: { restoreLimitsOfNewUser: async () => {} } });
mock.module('../../auth.config', { namedExports: { authConfig: { callbacks: {} } } });
mock.module('../admission', {
  namedExports: { admitSignIn: async () => ({ admitted: true }), gateSignIn: async () => true },
});
mock.module('../email-linking', {
  namedExports: { EmailTakenError: class extends Error {}, logEmailTaken: () => {}, gateEmailLink: async () => true },
});
mock.module('../auth-allowlist', {
  namedExports: { readAllowlistFromEnv: () => ({}), shouldAllowSignIn: () => true },
});
mock.module('../user-by-email', { namedExports: { linkedEmail: async () => null } });
mock.module('../mobile-token', {
  namedExports: {
    encodeMobileToken: async () => 'token',
    upsertProviderUser: async ({ providerAccountId: id, email }: { providerAccountId: string; email: string }) => ({
      id, email, name: null, image: null, isNewUser: false,
    }),
  },
});

let webSignedIn: typeof import('../web-sign-in').webSignedIn;
let completeMobileSignIn: typeof import('../mobile-signin').completeMobileSignIn;
before(async () => {
  ({ webSignedIn } = await import('../web-sign-in'));
  ({ completeMobileSignIn } = await import('../mobile-signin'));
});
beforeEach(() => {
  LOGS.length = 0;
});

const mobile = (id: string) =>
  completeMobileSignIn(
    {
      provider: 'google', providerAccountId: id, email: 'fan@test.local',
      name: null, image: null, emailVerified: true, linkByEmail: true,
    },
    'secret',
  );

describe('sign-in log lines', () => {
  it('marks a free or test account on the website, and nobody else', async () => {
    await webSignedIn({ user: { id: FREE, email: 'fan@test.local' }, isNewUser: false });
    await webSignedIn({ user: { id: 'fan', email: 'fan@test.local' }, isNewUser: false });
    assert.deepEqual(LOGS, [
      { event: 'auth.signin', userId: FREE, isNewUser: false, free: true },
      { event: 'auth.signin', userId: 'fan', isNewUser: false },
    ]);
  });

  it('does the same in the app', async () => {
    assert.equal((await mobile(FREE)).status, 200);
    assert.equal((await mobile('fan')).status, 200);
    assert.deepEqual(LOGS, [
      { event: 'auth.mobile_signin', userId: FREE, provider: 'google', free: true },
      { event: 'auth.mobile_signin', userId: 'fan', provider: 'google' },
    ]);
  });
});
