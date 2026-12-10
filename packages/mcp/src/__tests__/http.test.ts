import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  PUBLIC_LIMITS,
  authorizationServerMetadataResponse,
  corsPreflight,
  decideAuthorization,
  handleMcpRequest,
  handleRegisterRequest,
  handleTokenRequest,
  protectedResourceMetadataResponse,
  type McpHttpDeps,
} from '../http';
import { NOW, USER_ID, asDb, scriptedDb } from './_helpers';

const BASE = 'https://showbook.test';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const VERIFIER = 'v'.repeat(50);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');

let ip = 0;
function deps(fake = scriptedDb({ authUserId: null })) {
  ip += 1;
  return { db: asDb(fake), baseUrl: BASE, now: () => NOW, clientIp: `10.0.0.${ip}` };
}

describe('metadata and CORS', () => {
  it('serves both metadata documents with CORS', async () => {
    const as = authorizationServerMetadataResponse({ baseUrl: BASE });
    assert.equal(as.headers.get('access-control-allow-origin'), '*');
    assert.equal((await as.json()).issuer, BASE);
    const pr = protectedResourceMetadataResponse({ baseUrl: BASE });
    assert.equal((await pr.json()).resource, `${BASE}/api/mcp`);
    const pre = corsPreflight();
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get('access-control-allow-headers')!, /Authorization/);
  });
});

describe('handleRegisterRequest', () => {
  const post = (body: string) =>
    new Request(`${BASE}/api/oauth/register`, { method: 'POST', body, headers: { 'content-type': 'application/json' } });

  it('returns 201 with the client', async () => {
    const res = await handleRegisterRequest(post(JSON.stringify({ redirect_uris: [REDIRECT] })), deps());
    assert.equal(res.status, 201);
    assert.match((await res.json()).client_id, /^sbc_/);
  });

  it('returns 400 for bad JSON or metadata', async () => {
    assert.equal((await handleRegisterRequest(post('{'), deps())).status, 400);
    const res = await handleRegisterRequest(post('{"redirect_uris":["ftp://x"]}'), deps());
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'invalid_redirect_uri');
  });

  it('rate-limits registrations per IP', async () => {
    const d = deps();
    for (let i = 0; i < PUBLIC_LIMITS.register.max; i += 1) {
      await handleRegisterRequest(post(JSON.stringify({ redirect_uris: [REDIRECT] })), d);
    }
    const res = await handleRegisterRequest(post(JSON.stringify({ redirect_uris: [REDIRECT] })), d);
    assert.equal(res.status, 429);
  });
});

describe('handleTokenRequest', () => {
  const post = (form: Record<string, string>) =>
    new Request(`${BASE}/api/oauth/token`, { method: 'POST', body: new URLSearchParams(form).toString() });

  it('exchanges a code for tokens with no-store caching', async () => {
    const fake = scriptedDb({
      authUserId: null,
      selectResults: [[{ grantId: 'g', redirectUri: REDIRECT, codeChallenge: CHALLENGE, expiresAt: new Date(NOW.getTime() + 60_000), usedAt: null, clientId: 'c', revokedAt: null }]],
      updateResults: [[{ grantId: 'g' }]],
    });
    const res = await handleTokenRequest(
      post({ grant_type: 'authorization_code', code: 'x', client_id: 'c', redirect_uri: REDIRECT, code_verifier: VERIFIER }),
      deps(fake),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal((await res.json()).token_type, 'Bearer');
  });

  it('returns the OAuth error body without the status field', async () => {
    const res = await handleTokenRequest(post({ grant_type: 'password' }), deps());
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(await res.json()).sort(), ['error', 'error_description']);
  });

  it('rate-limits per IP', async () => {
    const d = deps();
    for (let i = 0; i < PUBLIC_LIMITS.token.max; i += 1) await handleTokenRequest(post({}), d);
    assert.equal((await handleTokenRequest(post({}), d)).status, 429);
  });
});

describe('decideAuthorization', () => {
  const client = { id: 'c', name: 'Claude', redirectUris: [REDIRECT], createdAt: NOW };
  const params = {
    client_id: 'c',
    redirect_uri: REDIRECT,
    response_type: 'code',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    state: 'st',
  };

  it('approves into a code redirect', async () => {
    const fake = scriptedDb({ authUserId: null, selectResults: [[client]], insertResults: [[{ id: 'g' }]] });
    const res = await decideAuthorization(deps(fake), { userId: USER_ID, params, approve: true });
    const url = new URL((await res.json()).redirectTo);
    assert.ok(url.searchParams.get('code'));
    assert.equal(url.searchParams.get('state'), 'st');
  });

  it('denies into an access_denied redirect', async () => {
    const fake = scriptedDb({ authUserId: null, selectResults: [[client]] });
    const res = await decideAuthorization(deps(fake), { userId: USER_ID, params, approve: false });
    const url = new URL((await res.json()).redirectTo);
    assert.equal(url.searchParams.get('error'), 'access_denied');
  });

  it('redirects protocol errors but not client errors', async () => {
    const bad = scriptedDb({ authUserId: null, selectResults: [[client]] });
    const res = await decideAuthorization(deps(bad), {
      userId: USER_ID,
      params: { ...params, code_challenge_method: 'plain' },
      approve: true,
    });
    assert.equal(new URL((await res.json()).redirectTo).searchParams.get('error'), 'invalid_request');

    const unknown = scriptedDb({ authUserId: null, selectResults: [[]] });
    const res2 = await decideAuthorization(deps(unknown), { userId: USER_ID, params, approve: true });
    assert.equal(res2.status, 400);
    assert.equal((await res2.json()).redirectTo, undefined);
  });
});

describe('handleMcpRequest', () => {
  const tokenRow = {
    userId: USER_ID,
    email: 'fan@example.com',
    grantId: 'g',
    expiresAt: new Date(NOW.getTime() + 60_000),
    tokenRevokedAt: null,
    grantRevokedAt: null,
  };

  function mcpDeps(over: Partial<McpHttpDeps> = {}, rows: unknown[][] = [[tokenRow]]): McpHttpDeps {
    return {
      ...deps(scriptedDb({ authUserId: null, selectResults: rows })),
      isEmailAllowed: () => true,
      makeCaller: () =>
        ({
          shows: { countsByMode: async () => ({ logbook: 2, upcoming: 1 }) },
          preferences: { get: async () => ({ preferences: {}, regions: [] }) },
          performers: { count: async () => 3 },
          venues: { count: async () => 4 },
        }) as never,
      ...over,
    };
  }

  function rpc(body: unknown, auth: string | null = 'Bearer good-token') {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    };
    if (auth) headers.authorization = auth;
    return new Request(`${BASE}/api/mcp`, { method: 'POST', headers, body: JSON.stringify(body) });
  }

  it('answers 401 with the resource metadata pointer when there is no token', async () => {
    const res = await handleMcpRequest(rpc({}, null), mcpDeps());
    assert.equal(res.status, 401);
    assert.equal(
      res.headers.get('www-authenticate'),
      `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource"`,
    );
  });

  it('answers 401 invalid_token for an unknown or no-longer-allowlisted user', async () => {
    const unknown = await handleMcpRequest(rpc({}), mcpDeps({}, [[]]));
    assert.equal(unknown.status, 401);
    assert.match(unknown.headers.get('www-authenticate')!, /invalid_token/);

    const blocked = await handleMcpRequest(rpc({}), mcpDeps({ isEmailAllowed: () => false }));
    assert.equal(blocked.status, 401);
  });

  it('initializes, lists tools and runs one as the token owner', async () => {
    const init = await handleMcpRequest(
      rpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
      }),
      mcpDeps(),
    );
    assert.equal(init.status, 200);
    const initBody = await init.json();
    assert.equal(initBody.result.serverInfo.name, 'showbook');

    const list = await handleMcpRequest(rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), mcpDeps());
    const tools = (await list.json()).result.tools as { name: string }[];
    assert.ok(tools.some((t) => t.name === 'add_show'));

    let seenUser: string | undefined;
    const call = await handleMcpRequest(
      rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'profile', arguments: {} } }),
      mcpDeps({
        makeCaller: (userId) => {
          seenUser = userId;
          return mcpDeps().makeCaller(userId);
        },
      }),
    );
    const result = (await call.json()).result;
    assert.equal(seenUser, USER_ID);
    assert.deepEqual(JSON.parse(result.content[0].text).shows, { logbook: 2, upcoming: 1 });
  });
});
