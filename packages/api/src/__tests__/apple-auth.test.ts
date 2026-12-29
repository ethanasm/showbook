import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import {
  AppleCodeRejectedError,
  appleClientSecret,
  appleConfig,
  exchangeAppleAppCode,
  revokeAppleAccount,
} from '../apple-auth';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const ENV = { APPLE_TEAM_ID: 'TEAM', APPLE_KEY_ID: 'KEY', APPLE_PRIVATE_KEY: PEM } as unknown as NodeJS.ProcessEnv;
const config = appleConfig(ENV)!;

const jwt = (claims: object) =>
  ['{}', JSON.stringify(claims), 'sig'].map((p) => Buffer.from(p).toString('base64url')).join('.');
const CLAIMS = {
  iss: 'https://appleid.apple.com',
  aud: 'me.ethanasm.showbook',
  sub: '001.abc',
  email: 'x@privaterelay.appleid.com',
  email_verified: 'true',
};

function fakeApple(status: number, body: unknown) {
  const calls: { url: string; form: URLSearchParams }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, form: init.body as URLSearchParams });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe('appleConfig', () => {
  it('is off until all three values are set, and for an unreadable key', () => {
    for (const key of Object.keys(ENV)) assert.equal(appleConfig({ ...ENV, [key]: '' }), null);
    assert.equal(appleConfig({ ...ENV, APPLE_PRIVATE_KEY: 'nonsense' }), null);
  });
  it('reads the key with escaped newlines or as one base64 line', () => {
    assert.ok(appleConfig({ ...ENV, APPLE_PRIVATE_KEY: PEM.replace(/\n/g, '\\n') }));
    assert.ok(appleConfig({ ...ENV, APPLE_PRIVATE_KEY: Buffer.from(PEM).toString('base64') }));
  });
});

it('signs a client secret Apple can verify', () => {
  const now = 1_800_000_000_000;
  const [head, claims, sig] = appleClientSecret(config, 'client', now).split('.') as [string, string, string];
  const read = (p: string) => JSON.parse(Buffer.from(p, 'base64url').toString()) as object;
  assert.deepEqual(read(head), { alg: 'ES256', kid: 'KEY' });
  assert.deepEqual(read(claims), {
    iss: 'TEAM',
    iat: now / 1000,
    exp: now / 1000 + 600,
    aud: 'https://appleid.apple.com',
    sub: 'client',
  });
  assert.ok(
    verify(
      'sha256',
      Buffer.from(`${head}.${claims}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sig, 'base64url'),
    ),
  );
});

describe('exchangeAppleAppCode', () => {
  it('returns who Apple says it is', async () => {
    const idToken = jwt(CLAIMS);
    const { impl, calls } = fakeApple(200, { id_token: idToken, refresh_token: 'r1' });
    assert.deepEqual(await exchangeAppleAppCode(config, 'the-code', impl), {
      sub: '001.abc',
      email: CLAIMS.email,
      emailVerified: true,
      idToken,
      refreshToken: 'r1',
    });
    assert.equal(calls[0]!.form.get('client_id'), 'me.ethanasm.showbook');
    assert.equal(calls[0]!.form.get('code'), 'the-code');
  });
  it('tells a refused code from a broken setup', async () => {
    await assert.rejects(
      exchangeAppleAppCode(config, 'c', fakeApple(400, { error: 'invalid_grant' }).impl),
      AppleCodeRejectedError,
    );
    await assert.rejects(
      exchangeAppleAppCode(config, 'c', fakeApple(400, { error: 'invalid_client' }).impl),
      /invalid_client/,
    );
  });
  it('refuses a token meant for another app, or with no email', async () => {
    for (const bad of [{ ...CLAIMS, aud: 'other' }, { ...CLAIMS, email: undefined }]) {
      await assert.rejects(
        exchangeAppleAppCode(config, 'c', fakeApple(200, { id_token: jwt(bad) }).impl),
        /unexpected claims/,
      );
    }
  });
});

describe('revokeAppleAccount', () => {
  const account = { refresh_token: 'r1', id_token: jwt(CLAIMS) };
  it('revokes as the client the token was issued to', async () => {
    const web = { refresh_token: 'r2', id_token: jwt({ ...CLAIMS, aud: 'me.ethanasm.showbook.web' }) };
    for (const [acct, client] of [
      [account, 'me.ethanasm.showbook'],
      [web, 'me.ethanasm.showbook.web'],
    ] as const) {
      const { impl, calls } = fakeApple(200, undefined);
      assert.equal(await revokeAppleAccount(acct, 'u', { config, fetchImpl: impl }), true);
      assert.equal(calls[0]!.form.get('client_id'), client);
      assert.equal(calls[0]!.form.get('token'), acct.refresh_token);
    }
  });
  it('never throws', async () => {
    assert.equal(
      await revokeAppleAccount(account, 'u', { config, fetchImpl: fakeApple(400, {}).impl }),
      false,
    );
    assert.equal(await revokeAppleAccount(account, 'u', { config: null }), false);
    assert.equal(await revokeAppleAccount({ refresh_token: null, id_token: null }, 'u', { config }), false);
  });
});
