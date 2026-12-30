import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.AUTH_SECRET = 'request-user-test-secret';
delete process.env.AUTH_ALLOWED_EMAILS;
delete process.env.AUTH_ALLOWED_DOMAINS;

let cookieUser: string | null = null;
let active = true;

mock.module('@/auth', {
  namedExports: { auth: async () => (cookieUser ? { user: { id: cookieUser } } : null) },
});
mock.module('@showbook/api', { namedExports: { isUserActive: async () => active } });

const log = { info() {}, warn() {}, error() {}, debug() {} } as never;

async function resolve(authorization?: string): Promise<string | null> {
  const { resolveRequestUserId } = await import('../request-user');
  const headers = authorization ? { authorization } : undefined;
  return resolveRequestUserId(new Request('https://example.test/api/x', { headers }), log);
}

async function appToken(): Promise<string> {
  const { encodeMobileToken } = await import('../mobile-token');
  return encodeMobileToken({
    userId: 'app-user',
    email: 'app@example.test',
    name: null,
    image: null,
    secret: process.env.AUTH_SECRET!,
  });
}

beforeEach(() => {
  cookieUser = null;
  active = true;
});

test('a web request is the cookie session', async () => {
  assert.equal(await resolve(), null);
  cookieUser = 'web-user';
  assert.equal(await resolve(), 'web-user');
});

test('an app request is the user its token names', async () => {
  assert.equal(await resolve(`Bearer ${await appToken()}`), 'app-user');
});

test('a forged token or an account that was switched off gets nobody', async () => {
  assert.equal(await resolve('Bearer nope'), null);
  active = false;
  assert.equal(await resolve(`Bearer ${await appToken()}`), null);
});
