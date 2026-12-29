import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { decode } from 'next-auth/jwt';
import { DEMO_USER_EMAIL, DEMO_USER_ID, demoSessionOpen } from '@showbook/shared';
import { isEmailAllowed, readAllowlistFromEnv } from '../auth-allowlist';
import { clientIpKey } from '../client-ip';

// The real package builds a tRPC server, which refuses to load under jsdom.
// Its own integration test covers `ensureDemoUser`.
let limited = false;
let seedError: Error | null = null;
mock.module('@showbook/api', {
  namedExports: {
    isRateLimited: () => limited,
    ensureDemoUser: async () => {
      if (seedError) throw seedError;
      return USER;
    },
  },
});
const load = () => import('../demo-session');

const USER = { id: DEMO_USER_ID, email: DEMO_USER_EMAIL, name: 'Demo', image: null };

async function withEnv(env: Record<string, string | undefined>, fn: () => unknown) {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const apply = (e: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(e)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  apply(env);
  try {
    await fn();
  } finally {
    apply(saved);
  }
}

describe('demo session', () => {
  it('carries the id but no sub, so Auth.js cannot link a Google account to it', async () => {
    const { encodeDemoCookie, sessionCookieName } = await load();
    for (const secure of [true, false]) {
      const token = await encodeDemoCookie({ user: USER, secret: 's3cret', secure });
      const payload = await decode({ token, secret: 's3cret', salt: sessionCookieName(secure) });
      assert.equal(payload?.id, DEMO_USER_ID);
      assert.equal(payload?.email, DEMO_USER_EMAIL);
      assert.equal(payload?.sub, undefined);
      const left = (payload?.demoUntil as number) - Date.now();
      assert.ok(left > 23 * 3_600_000 && left <= 24 * 3_600_000);
    }
  });

  it('ends after a day even though Auth.js keeps renewing the cookie', async () => {
    const soon = { demoUntil: Date.now() + 1_000 };
    await withEnv({ SHOWBOOK_DEMO_ENABLED: '1' }, () => {
      assert.equal(demoSessionOpen(soon), true);
      assert.equal(demoSessionOpen({ demoUntil: Date.now() - 1 }), false);
      assert.equal(demoSessionOpen({}), false);
    });
    await withEnv({ SHOWBOOK_DEMO_ENABLED: undefined }, () => assert.equal(demoSessionOpen(soon), false));
  });

  it('is refused while the demo is off, and without a secret', async () => {
    const { enterDemo } = await load();
    await withEnv({ SHOWBOOK_DEMO_ENABLED: undefined }, async () => {
      assert.deepEqual(await enterDemo(new Headers()), { ok: false, reason: 'disabled' });
    });
    await withEnv(
      { SHOWBOOK_DEMO_ENABLED: '1', AUTH_SECRET: undefined, NEXTAUTH_SECRET: undefined },
      async () => {
        assert.deepEqual(await enterDemo(new Headers()), { ok: false, reason: 'failed' });
      },
    );
  });

  it('opens when on, and reports a rate limit or a failed seed', async () => {
    const { enterDemo } = await load();
    await withEnv({ SHOWBOOK_DEMO_ENABLED: '1', AUTH_SECRET: 's3cret' }, async () => {
      assert.deepEqual(await enterDemo(new Headers()), { ok: true, user: USER, secret: 's3cret' });
      seedError = new Error('db down');
      assert.deepEqual(await enterDemo(new Headers()), { ok: false, reason: 'failed' });
      seedError = null;
      limited = true;
      assert.deepEqual(await enterDemo(new Headers()), { ok: false, reason: 'rate_limited' });
      limited = false;
    });
  });

  it('passes the allowlist only while the demo is on', async () => {
    const allowed = () => isEmailAllowed(DEMO_USER_EMAIL, readAllowlistFromEnv());
    const list = { AUTH_ALLOWED_EMAILS: 'a@example.com', AUTH_ALLOWED_DOMAINS: undefined };
    await withEnv({ ...list, SHOWBOOK_DEMO_ENABLED: undefined }, () => assert.equal(allowed(), false));
    await withEnv({ ...list, SHOWBOOK_DEMO_ENABLED: '1' }, () => assert.equal(allowed(), true));
  });

  it('leaves an open deployment open', async () => {
    await withEnv(
      { AUTH_ALLOWED_EMAILS: undefined, AUTH_ALLOWED_DOMAINS: undefined, SHOWBOOK_DEMO_ENABLED: '1' },
      () => assert.equal(isEmailAllowed('anyone@example.com', readAllowlistFromEnv()), true),
    );
  });
});

describe('clientIpKey', () => {
  it('prefers the proxy headers and falls back to one bucket', () => {
    assert.equal(clientIpKey(new Headers({ 'cf-connecting-ip': '1', 'x-forwarded-for': '2' })), '1');
    assert.equal(clientIpKey(new Headers({ 'x-forwarded-for': '2, 3' })), '2');
    assert.equal(clientIpKey(new Headers()), 'anonymous');
  });
});
