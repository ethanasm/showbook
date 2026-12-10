/**
 * End-to-end OAuth + MCP flow against real Postgres. The unit tests drive
 * the same handlers through the scripted fake DB; this file checks the
 * SQL itself: the grant/code/token rows, the atomic code claim, refresh
 * rotation, reuse detection, and revocation from Preferences.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/mcp test:integration
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { mcpOauthClients } from '@showbook/db';
import {
  cleanupByPrefix,
  createTestShow,
  createTestUser,
  createTestVenue,
  db,
  fakeUuid,
  withTimeout,
} from '@showbook/api/src/__tests__/_test-helpers';
import { appRouter } from '@showbook/api';
import { createContext } from '@showbook/api/src/trpc';
import { callerForUser } from '../caller';
import {
  decideAuthorization,
  handleMcpRequest,
  handleRegisterRequest,
  handleTokenRequest,
  type McpHttpDeps,
} from '../http';

const PREFIX = 'mcpf10w0';
const USER = `${PREFIX}-user`;
const VENUE = fakeUuid(PREFIX, 'venue');
const SHOW = fakeUuid(PREFIX, 'show');
const BASE = 'https://showbook.test';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const clientIds: string[] = [];

const deps = (): McpHttpDeps => ({
  db,
  baseUrl: BASE,
  clientIp: `${PREFIX}-ip`,
  isEmailAllowed: () => true,
  makeCaller: callerForUser,
});

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function form(body: Record<string, string>): Request {
  return new Request(`${BASE}/api/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
}

function mcp(token: string, body: unknown): Request {
  return new Request(`${BASE}/api/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  });
}

async function register(): Promise<string> {
  const res = await handleRegisterRequest(
    new Request(`${BASE}/api/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Claude', redirect_uris: [REDIRECT] }),
    }),
    deps(),
  );
  assert.equal(res.status, 201);
  const { client_id } = (await res.json()) as { client_id: string };
  clientIds.push(client_id);
  return client_id;
}

async function authorize(clientId: string, challenge: string): Promise<string> {
  const res = await decideAuthorization(deps(), {
    userId: USER,
    approve: true,
    params: {
      response_type: 'code',
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'st',
      resource: `${BASE}/api/mcp`,
    },
  });
  const { redirectTo } = (await res.json()) as { redirectTo: string };
  const url = new URL(redirectTo);
  assert.equal(url.searchParams.get('state'), 'st');
  return url.searchParams.get('code')!;
}

describe('MCP OAuth flow (integration)', () => {
  before(() =>
    withTimeout(45_000, async () => {
      await cleanupByPrefix(PREFIX);
      await createTestUser(USER);
      await createTestVenue({ id: VENUE, name: 'Test Hall', city: 'Testville' });
      await createTestShow({ id: SHOW, userId: USER, venueId: VENUE, date: '2025-03-01', state: 'past' });
    }),
  );

  after(() =>
    withTimeout(45_000, async () => {
      // Grants, codes and tokens cascade from the user row.
      await cleanupByPrefix(PREFIX);
      if (clientIds.length) await db.delete(mcpOauthClients).where(inArray(mcpOauthClients.id, clientIds));
    }),
  );

  it('registers, authorizes, issues tokens and serves tools as the user', async () => {
    const clientId = await register();
    const { verifier, challenge } = pkce();
    const code = await authorize(clientId, challenge);

    const tokenRes = await handleTokenRequest(
      form({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier }),
      deps(),
    );
    assert.equal(tokenRes.status, 200);
    const tokens = (await tokenRes.json()) as { access_token: string; refresh_token: string };

    const call = await handleMcpRequest(
      mcp(tokens.access_token, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_shows', arguments: {} },
      }),
      deps(),
    );
    assert.equal(call.status, 200);
    const result = (await call.json()).result;
    assert.notEqual(result.isError, true, result.content?.[0]?.text);
    const payload = JSON.parse(result.content[0].text) as { total: number; shows: { id: string }[] };
    assert.equal(payload.total, 1);
    assert.equal(payload.shows[0].id, SHOW);

    // A replayed code is refused and burns the grant, access token included.
    const replay = await handleTokenRequest(
      form({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier }),
      deps(),
    );
    assert.equal(replay.status, 400);
    const afterReplay = await handleMcpRequest(
      mcp(tokens.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      deps(),
    );
    assert.equal(afterReplay.status, 401);
  });

  it('rotates refresh tokens, detects reuse, and honours revocation from Preferences', async () => {
    const clientId = await register();
    const { verifier, challenge } = pkce();
    const code = await authorize(clientId, challenge);
    const first = (await (
      await handleTokenRequest(
        form({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier }),
        deps(),
      )
    ).json()) as { access_token: string; refresh_token: string };

    const refreshed = await handleTokenRequest(
      form({ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: clientId }),
      deps(),
    );
    assert.equal(refreshed.status, 200);
    const second = (await refreshed.json()) as { access_token: string; refresh_token: string };
    assert.notEqual(second.refresh_token, first.refresh_token);

    // The connection shows up on Preferences with the client's name.
    const prefs = appRouter.createCaller(createContext({ session: { user: { id: USER } } }));
    const connections = await prefs.mcpConnections.list();
    assert.ok(connections.some((c) => c.clientName === 'Claude'));

    const ok = await handleMcpRequest(mcp(second.access_token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }), deps());
    assert.equal(ok.status, 200);

    // Disconnect every remaining connection; the fresh access token dies with its grant.
    for (const c of connections) await prefs.mcpConnections.revoke({ id: c.id });
    assert.deepEqual(await prefs.mcpConnections.list(), []);
    const revoked = await handleMcpRequest(
      mcp(second.access_token, { jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      deps(),
    );
    assert.equal(revoked.status, 401);

    // And the rotated-out refresh token is refused.
    const reuse = await handleTokenRequest(
      form({ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: clientId }),
      deps(),
    );
    assert.equal(reuse.status, 400);
  });
});
