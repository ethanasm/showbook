import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { hashToken, randomToken, verifyPkceS256 } from '../oauth/crypto';
import {
  OAUTH_PATHS,
  TTL,
  authorizationServerMetadata,
  protectedResourceMetadata,
  wwwAuthenticate,
  trimTrailingSlashes,
} from '../oauth/metadata';
import {
  approveAuthorization,
  authenticateAccessToken,
  buildRedirect,
  exchangeToken,
  isAllowedRedirectUri,
  registerClient,
  validateAuthorizeRequest,
} from '../oauth/store';
import { NOW, USER_ID, asDb, scriptedDb } from './_helpers';

const BASE = 'https://showbook.test';
const RESOURCE = `${BASE}${OAUTH_PATHS.mcp}`;
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const VERIFIER = 'v'.repeat(43) + '-._~0123';
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const later = (ms: number) => new Date(NOW.getTime() + ms);

function db(opts: Parameters<typeof scriptedDb>[0] = {}) {
  return scriptedDb({ authUserId: null, ...opts });
}

describe('oauth crypto', () => {
  it('issues distinct base64url tokens and hashes them deterministically', () => {
    const a = randomToken();
    assert.match(a, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(a, randomToken());
    assert.equal(hashToken(a), hashToken(a));
    assert.notEqual(hashToken(a), a);
  });

  it('verifies S256 PKCE and rejects malformed verifiers', () => {
    assert.equal(verifyPkceS256(VERIFIER, CHALLENGE), true);
    assert.equal(verifyPkceS256(`${VERIFIER}x`, CHALLENGE), false);
    assert.equal(verifyPkceS256('short', CHALLENGE), false);
    assert.equal(verifyPkceS256(VERIFIER, 'not-the-same-length'), false);
  });
});

describe('oauth metadata', () => {
  it('points every endpoint at the base URL', () => {
    const as = authorizationServerMetadata(`${BASE}/`);
    assert.equal(as.issuer, BASE);
    assert.equal(as.authorization_endpoint, `${BASE}/oauth/authorize`);
    assert.equal(as.token_endpoint, `${BASE}/api/oauth/token`);
    assert.equal(as.registration_endpoint, `${BASE}/api/oauth/register`);
    assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
    const pr = protectedResourceMetadata(BASE);
    assert.equal(pr.resource, RESOURCE);
    assert.deepEqual(pr.authorization_servers, [BASE]);
  });

  it('builds the WWW-Authenticate challenge', () => {
    assert.equal(
      wwwAuthenticate(BASE),
      `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource"`,
    );
    assert.match(wwwAuthenticate(BASE, 'invalid_token'), /^Bearer error="invalid_token", /);
  });
});

describe('trimTrailingSlashes', () => {
  it('strips any run of trailing slashes and nothing else', () => {
    assert.equal(trimTrailingSlashes('https://x.test///'), 'https://x.test');
    assert.equal(trimTrailingSlashes('https://x.test/a'), 'https://x.test/a');
    assert.equal(trimTrailingSlashes('///'), '');
    assert.equal(trimTrailingSlashes(''), '');
  });

  it('is linear on long runs of slashes', () => {
    const input = `a${'/'.repeat(200_000)}b`;
    assert.equal(trimTrailingSlashes(input), input);
  });
});

describe('registerClient', () => {
  it('accepts https and loopback http redirect URIs only', () => {
    assert.equal(isAllowedRedirectUri(REDIRECT), true);
    assert.equal(isAllowedRedirectUri('http://localhost:33418/callback'), true);
    assert.equal(isAllowedRedirectUri('http://127.0.0.1:9/cb'), true);
    assert.equal(isAllowedRedirectUri('http://evil.example/cb'), false);
    assert.equal(isAllowedRedirectUri('myapp://callback'), false);
    assert.equal(isAllowedRedirectUri('https://x.example/cb#frag'), false);
    assert.equal(isAllowedRedirectUri('https://user:pw@x.example/cb'), false);
    assert.equal(isAllowedRedirectUri('not a url'), false);
  });

  it('registers a public client', async () => {
    const res = await registerClient(
      asDb(db()),
      { client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' },
      NOW,
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.match(res.value.client_id, /^sbc_/);
    assert.equal(res.value.client_name, 'Claude');
    assert.equal(res.value.token_endpoint_auth_method, 'none');
    assert.equal(res.value.client_id_issued_at, Math.floor(NOW.getTime() / 1000));
  });

  it('defaults the name and rejects bad metadata', async () => {
    const named = await registerClient(asDb(db()), { redirect_uris: [REDIRECT] }, NOW);
    assert.equal(named.ok && named.value.client_name, 'MCP client');

    const cases: [unknown, string][] = [
      [{}, 'invalid_client_metadata'],
      [{ redirect_uris: ['http://evil.example/cb'] }, 'invalid_redirect_uri'],
      [{ redirect_uris: [REDIRECT], grant_types: ['client_credentials'] }, 'invalid_client_metadata'],
      [{ redirect_uris: [REDIRECT], response_types: ['token'] }, 'invalid_client_metadata'],
    ];
    for (const [body, error] of cases) {
      const res = await registerClient(asDb(db()), body, NOW);
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.error.error, error);
    }
  });
});

const client = { id: 'sbc_1', name: 'Claude', redirectUris: [REDIRECT], createdAt: NOW };
const goodParams = {
  client_id: 'sbc_1',
  redirect_uri: REDIRECT,
  response_type: 'code',
  code_challenge: CHALLENGE,
  code_challenge_method: 'S256',
  state: 'xyz',
  resource: RESOURCE,
};

describe('validateAuthorizeRequest', () => {
  it('accepts a well-formed request', async () => {
    const res = await validateAuthorizeRequest(asDb(db({ selectResults: [[client]] })), goodParams, RESOURCE);
    assert.deepEqual(res, {
      ok: true,
      value: { clientId: 'sbc_1', clientName: 'Claude', redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: 'xyz' },
    });
  });

  it('never redirects for an unknown client or unregistered redirect URI', async () => {
    const missing = await validateAuthorizeRequest(asDb(db()), {}, RESOURCE);
    assert.deepEqual(missing, { ok: false, redirectable: false, message: 'Missing client_id.' });
    const unknown = await validateAuthorizeRequest(asDb(db({ selectResults: [[]] })), goodParams, RESOURCE);
    assert.equal(unknown.ok || unknown.redirectable, false);
    const otherUri = await validateAuthorizeRequest(
      asDb(db({ selectResults: [[client]] })),
      { ...goodParams, redirect_uri: 'https://attacker.example/cb' },
      RESOURCE,
    );
    assert.equal(otherUri.ok || otherUri.redirectable, false);
  });

  it('redirects with an error for bad response type, PKCE or resource', async () => {
    const cases: [Record<string, string | undefined>, string][] = [
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ code_challenge: undefined }, 'invalid_request'],
      [{ code_challenge: 'too-short' }, 'invalid_request'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
    ];
    for (const [override, error] of cases) {
      const res = await validateAuthorizeRequest(
        asDb(db({ selectResults: [[client]] })),
        { ...goodParams, ...override },
        RESOURCE,
      );
      assert.equal(res.ok, false);
      if (!res.ok && res.redirectable) {
        assert.equal(res.error, error);
        assert.equal(res.state, 'xyz');
      } else {
        assert.fail(`expected a redirectable error for ${JSON.stringify(override)}`);
      }
    }
  });

  it('accepts the resource with a trailing slash, or none', async () => {
    for (const resource of [`${RESOURCE}/`, undefined]) {
      const res = await validateAuthorizeRequest(
        asDb(db({ selectResults: [[client]] })),
        { ...goodParams, resource, state: undefined },
        RESOURCE,
      );
      assert.equal(res.ok, true);
      if (res.ok) assert.equal(res.value.state, null);
    }
  });
});

describe('buildRedirect and approveAuthorization', () => {
  it('keeps existing query params and drops nulls', () => {
    assert.equal(
      buildRedirect('http://localhost:9/cb?x=1', { code: 'c', state: null }),
      'http://localhost:9/cb?x=1&code=c',
    );
  });

  it('creates a grant and a code bound to the redirect and challenge', async () => {
    const fake = db({ insertResults: [[{ id: 'grant-1' }]] });
    const url = new URL(
      await approveAuthorization(
        asDb(fake),
        {
          userId: USER_ID,
          issuer: BASE,
          request: { clientId: 'sbc_1', clientName: 'Claude', redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: 's' },
        },
        NOW,
      ),
    );
    assert.equal(`${url.origin}${url.pathname}`, REDIRECT);
    assert.match(url.searchParams.get('code')!, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(url.searchParams.get('state'), 's');
    assert.equal(url.searchParams.get('iss'), BASE);
  });

  it('throws if the grant insert returns nothing', async () => {
    await assert.rejects(
      approveAuthorization(
        asDb(db({ insertResults: [[]] })),
        { userId: USER_ID, issuer: BASE, request: { clientId: 'c', clientName: 'n', redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: null } },
        NOW,
      ),
      /grant/,
    );
  });
});

function codeForm(over: Record<string, string> = {}) {
  return new URLSearchParams({
    grant_type: 'authorization_code',
    code: 'the-code',
    client_id: 'sbc_1',
    redirect_uri: REDIRECT,
    code_verifier: VERIFIER,
    ...over,
  });
}

const codeRow = {
  grantId: 'grant-1',
  redirectUri: REDIRECT,
  codeChallenge: CHALLENGE,
  expiresAt: later(TTL.codeMs),
  usedAt: null,
  clientId: 'sbc_1',
  revokedAt: null,
};

describe('exchangeToken: authorization_code', () => {
  it('issues an access and refresh token for a valid code', async () => {
    const fake = db({ selectResults: [[codeRow]], updateResults: [[{ grantId: 'grant-1' }]] });
    const res = await exchangeToken(asDb(fake), codeForm(), NOW);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.value.token_type, 'Bearer');
    assert.equal(res.value.expires_in, 3600);
    assert.notEqual(res.value.access_token, res.value.refresh_token);
  });

  it('rejects each way a code can be wrong', async () => {
    const cases: [Partial<typeof codeRow> | null, Record<string, string>, string][] = [
      [null, {}, 'Unknown authorization code'],
      [{ revokedAt: NOW as never }, {}, 'Authorization revoked'],
      [{ expiresAt: NOW }, {}, 'Authorization code expired'],
      [{}, { client_id: 'sbc_other' }, 'different client'],
      [{}, { redirect_uri: 'http://localhost:1/cb' }, 'different client'],
      [{}, { code_verifier: 'w'.repeat(43) }, 'PKCE'],
    ];
    for (const [row, form, message] of cases) {
      const fake = db({ selectResults: [row ? [{ ...codeRow, ...row }] : []] });
      const res = await exchangeToken(asDb(fake), codeForm(form), NOW);
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.equal(res.error.error, 'invalid_grant');
        assert.match(res.error.error_description, new RegExp(message));
      }
    }
  });

  it('revokes the grant when a used code is replayed', async () => {
    const fake = db({ selectResults: [[{ ...codeRow, usedAt: NOW }]] });
    const res = await exchangeToken(asDb(fake), codeForm(), NOW);
    assert.equal(!res.ok && res.error.error_description, 'Authorization code already used');
  });

  it('loses a race to a concurrent exchange of the same code', async () => {
    const fake = db({ selectResults: [[codeRow]], updateResults: [[]] });
    const res = await exchangeToken(asDb(fake), codeForm(), NOW);
    assert.equal(!res.ok && res.error.error_description, 'Authorization code already used');
  });

  it('requires every parameter', async () => {
    const res = await exchangeToken(asDb(db()), new URLSearchParams({ grant_type: 'authorization_code' }), NOW);
    assert.equal(!res.ok && res.error.error, 'invalid_request');
  });
});

const refreshRow = {
  grantId: 'grant-1',
  expiresAt: later(TTL.refreshMs),
  tokenRevokedAt: null,
  clientId: 'sbc_1',
  grantRevokedAt: null,
};
const refreshForm = (over: Record<string, string> = {}) =>
  new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'rt', client_id: 'sbc_1', ...over });

describe('exchangeToken: refresh_token', () => {
  it('rotates the refresh token', async () => {
    const fake = db({ selectResults: [[refreshRow]], updateResults: [[{ grantId: 'grant-1' }]] });
    const res = await exchangeToken(asDb(fake), refreshForm(), NOW);
    assert.equal(res.ok, true);
  });

  it('rejects unknown, foreign, revoked, reused and expired tokens', async () => {
    const cases: [Partial<typeof refreshRow> | null, Record<string, string>, string, unknown[][]?][] = [
      [null, {}, 'Unknown refresh token'],
      [{}, { client_id: 'sbc_other' }, 'Unknown refresh token'],
      [{ grantRevokedAt: NOW as never }, {}, 'Authorization revoked'],
      [{ tokenRevokedAt: NOW as never }, {}, 'already used'],
      [{ expiresAt: NOW }, {}, 'expired'],
      [{}, {}, 'already used', [[]]],
    ];
    for (const [row, form, message, updateResults] of cases) {
      const fake = db({ selectResults: [row ? [{ ...refreshRow, ...row }] : []], updateResults });
      const res = await exchangeToken(asDb(fake), refreshForm(form), NOW);
      assert.equal(res.ok, false, message);
      if (!res.ok) assert.match(res.error.error_description, new RegExp(message));
    }
  });

  it('requires the token and client id', async () => {
    const res = await exchangeToken(asDb(db()), new URLSearchParams({ grant_type: 'refresh_token' }), NOW);
    assert.equal(!res.ok && res.error.error, 'invalid_request');
  });
});

describe('exchangeToken: other grants', () => {
  it('rejects unsupported grant types', async () => {
    const res = await exchangeToken(asDb(db()), new URLSearchParams({ grant_type: 'password' }), NOW);
    assert.equal(!res.ok && res.error.error, 'unsupported_grant_type');
  });
});

describe('authenticateAccessToken', () => {
  const row = {
    userId: USER_ID,
    email: 'fan@example.com',
    grantId: 'grant-1',
    expiresAt: later(60_000),
    tokenRevokedAt: null,
    grantRevokedAt: null,
  };

  it('returns the user for a live token', async () => {
    const user = await authenticateAccessToken(asDb(db({ selectResults: [[row]] })), 'at', NOW);
    assert.deepEqual(user, { userId: USER_ID, email: 'fan@example.com', grantId: 'grant-1' });
  });

  it('rejects unknown, revoked and expired tokens', async () => {
    for (const r of [null, { tokenRevokedAt: NOW }, { grantRevokedAt: NOW }, { expiresAt: NOW }]) {
      const fake = db({ selectResults: [r ? [{ ...row, ...r }] : []] });
      assert.equal(await authenticateAccessToken(asDb(fake), 'at', NOW), null);
    }
  });
});
