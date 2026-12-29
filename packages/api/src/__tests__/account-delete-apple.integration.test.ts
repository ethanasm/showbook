/**
 * Deleting an account revokes its Apple sign-in, and still deletes when Apple
 * can't be reached. Run like the other integration tests in this folder.
 */
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { accounts, db, eq, pgClient, users } from '@showbook/db';
import { saveAppleToken } from '../apple-tokens';
import { callerFor, createTestUser, withTimeout } from './_test-helpers';

const USER = `appledel-${Date.now().toString(36)}`;
const realFetch = globalThis.fetch;
const KEYS = ['APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY', 'TOKEN_KEY'] as const;
const saved = KEYS.map((k) => process.env[k]);

describe('account.delete with Sign in with Apple', () => {
  before(() => {
    process.env.APPLE_TEAM_ID = 'TEAM';
    process.env.APPLE_KEY_ID = 'KEY';
    process.env.TOKEN_KEY = '0'.repeat(64);
    process.env.APPLE_PRIVATE_KEY = generateKeyPairSync('ec', { namedCurve: 'P-256' })
      .privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  after(async () => {
    KEYS.forEach((k, i) => {
      if (saved[i] === undefined) delete process.env[k];
      else process.env[k] = saved[i];
    });
    await withTimeout(10_000, async () => {
      await db.delete(users).where(eq(users.id, USER));
      await pgClient.end({ timeout: 5 });
    });
  });

  for (const status of [200, 503]) {
    it(`deletes the account when Apple answers ${status}`, async () => {
      await createTestUser(USER);
      await db.insert(accounts).values({
        userId: USER,
        type: 'oidc',
        provider: 'apple',
        providerAccountId: USER,
        refresh_token: 'linked-by-authjs',
      });
      // Website sign-in, app sign-in, then the app again after removing it.
      for (const [clientId, token] of [
        ['me.ethanasm.showbook.web', 'web'],
        ['me.ethanasm.showbook', 'app-old'],
        ['me.ethanasm.showbook', 'app-new'],
      ] as const) {
        await saveAppleToken({ sub: USER, clientId, token });
      }
      const [row] = await db.select().from(accounts).where(eq(accounts.userId, USER));
      assert.doesNotMatch(row!.refresh_token!, /app-new|linked-by-authjs/);
      const revoked: string[] = [];
      globalThis.fetch = (async (url: string, init: RequestInit) => {
        assert.equal(url, 'https://appleid.apple.com/auth/revoke');
        revoked.push((init.body as URLSearchParams).get('token')!);
        return new Response(null, { status });
      }) as unknown as typeof fetch;
      assert.deepEqual(await callerFor(USER).account.delete({ confirmation: 'DELETE' }), {
        deleted: true,
      });
      assert.deepEqual(revoked.sort(), ['app-new', 'web']);
      assert.equal((await db.select().from(users).where(eq(users.id, USER))).length, 0);
    });
  }
});
