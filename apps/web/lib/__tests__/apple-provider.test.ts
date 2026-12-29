/**
 * The whole website round trip through Auth.js with Apple's endpoints faked:
 * the redirect out, then the form post back that browsers send without `Lax`
 * cookies.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { Auth, setEnvDefaults, type AuthConfig } from '@auth/core';
import { decode } from 'next-auth/jwt';
import { appleConfig } from '@showbook/api/src/apple-auth';
import { appleAuthOptions } from '../apple-provider';
import { authConfig } from '../../auth.config';

const ORIGIN = 'https://showbook.example';
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const config = appleConfig({
  APPLE_TEAM_ID: 'TEAM',
  APPLE_KEY_ID: 'KEY',
  APPLE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
} as unknown as NodeJS.ProcessEnv)!;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const cookieHeader = (res: Response, keep: (raw: string) => boolean = () => true) =>
  res.headers
    .getSetCookie()
    .filter(keep)
    .map((c) => c.split(';')[0])
    .join('; ');

describe('appleAuthOptions', () => {
  it('adds nothing when Apple is not set up', () => {
    assert.deepEqual(appleAuthOptions(authConfig.providers, null), {});
  });

  it('signs a visitor in through a cross-site form post', async () => {
    const options = {
      ...authConfig,
      ...appleAuthOptions(authConfig.providers, config),
      secret: 's3cret',
      basePath: '/api/auth',
      logger: { error: (e: Error) => assert.fail(e) },
    } as unknown as AuthConfig;
    setEnvDefaults({}, options);

    let nonce: string | null = null;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname.endsWith('openid-configuration')) {
        return Response.json({
          issuer: 'https://appleid.apple.com',
          authorization_endpoint: 'https://appleid.apple.com/auth/authorize',
          token_endpoint: 'https://appleid.apple.com/auth/token',
          jwks_uri: 'https://appleid.apple.com/auth/keys',
          id_token_signing_alg_values_supported: ['RS256'],
        });
      }
      assert.equal(url.pathname, '/auth/token');
      const form = new URLSearchParams(String(init?.body));
      assert.equal(form.get('client_id'), 'me.ethanasm.showbook.web');
      assert.equal(form.get('client_secret')?.split('.').length, 3);
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        iss: 'https://appleid.apple.com',
        aud: 'me.ethanasm.showbook.web',
        sub: '001.abc',
        email: 'x@privaterelay.appleid.com',
        email_verified: 'true',
        iat: now,
        exp: now + 600,
        nonce,
      };
      const part = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
      return Response.json({
        access_token: 'a',
        token_type: 'Bearer',
        refresh_token: 'r',
        id_token: `${part({ alg: 'RS256' })}.${part(claims)}.${part({})}`,
      });
    }) as typeof fetch;

    const csrf = await Auth(new Request(`${ORIGIN}/api/auth/csrf`), options);
    const { csrfToken } = (await csrf.json()) as { csrfToken: string };
    const out = await Auth(
      new Request(`${ORIGIN}/api/auth/signin/apple`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          cookie: cookieHeader(csrf),
        },
        body: new URLSearchParams({ csrfToken, callbackUrl: `${ORIGIN}/home` }),
      }),
      options,
    );
    const apple = new URL(out.headers.get('location')!);
    assert.equal(apple.origin + apple.pathname, 'https://appleid.apple.com/auth/authorize');
    assert.equal(apple.searchParams.get('response_mode'), 'form_post');
    assert.equal(apple.searchParams.get('redirect_uri'), `${ORIGIN}/api/auth/callback/apple`);
    nonce = apple.searchParams.get('nonce');

    const back = await Auth(
      new Request(`${ORIGIN}/api/auth/callback/apple`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: 'https://appleid.apple.com',
          // What a browser attaches to a post from another site.
          cookie: cookieHeader(out, (c) => /samesite=none/i.test(c) && /secure/i.test(c)),
        },
        body: new URLSearchParams({
          code: 'the-code',
          state: apple.searchParams.get('state')!,
          user: JSON.stringify({ name: { firstName: 'Ada', lastName: 'L' }, email: 'ignored' }),
        }),
      }),
      options,
    );
    assert.equal(back.headers.get('location'), `${ORIGIN}/home`);
    const session = back.headers
      .getSetCookie()
      .find((c) => c.startsWith('__Secure-authjs.session-token='))!;
    assert.match(session, /samesite=lax/i);
    const token = await decode({
      token: session.split(';')[0]!.split('=')[1],
      secret: 's3cret',
      salt: '__Secure-authjs.session-token',
    });
    assert.equal(token?.email, 'x@privaterelay.appleid.com');
    assert.equal(token?.name, 'Ada L');
  });
});
