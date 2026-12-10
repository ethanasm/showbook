import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { z } from 'zod';
import {
  mcpOauthClients,
  mcpOauthCodes,
  mcpOauthGrants,
  mcpOauthTokens,
  users,
  type Database,
} from '@showbook/db';
import { child } from '@showbook/observability';
import { hashToken, randomToken, verifyPkceS256 } from './crypto';
import { trimTrailingSlashes } from './metadata';
import { SCOPE, TTL } from './metadata';

const log = child({ component: 'mcp.oauth' });

export interface OAuthError {
  status: number;
  error:
    | 'invalid_request'
    | 'invalid_client'
    | 'invalid_grant'
    | 'unsupported_grant_type'
    | 'unsupported_response_type'
    | 'invalid_client_metadata'
    | 'invalid_redirect_uri';
  error_description: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: OAuthError };

function fail(status: number, error: OAuthError['error'], description: string): { ok: false; error: OAuthError } {
  return { ok: false, error: { status, error, error_description: description } };
}

// ---------------------------------------------------------------------------
// Dynamic client registration (RFC 7591)
// ---------------------------------------------------------------------------

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * https anywhere, or http on a loopback host (CLI clients such as Claude
 * Code run a local callback server, RFC 8252 §7.3). Custom schemes and
 * fragments are refused: there is no native app that needs them, and a
 * custom scheme can be claimed by any app on the device.
 */
export function isAllowedRedirectUri(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

const registrationSchema = z.object({
  client_name: z.string().trim().min(1).max(200).optional(),
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

export interface RegisteredClient {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: 'none';
  client_id_issued_at: number;
}

/**
 * Registers a public client. Whatever auth method the client asks for, it
 * gets `none`: Showbook issues no client secrets, and PKCE is what binds a
 * code to the client that started the flow.
 */
export async function registerClient(
  db: Database,
  body: unknown,
  now: Date,
): Promise<Result<RegisteredClient>> {
  const parsed = registrationSchema.safeParse(body);
  if (!parsed.success) {
    return fail(400, 'invalid_client_metadata', 'redirect_uris (1-10) is required');
  }
  const { redirect_uris: redirectUris } = parsed.data;
  const bad = redirectUris.find((u) => !isAllowedRedirectUri(u));
  if (bad) {
    return fail(400, 'invalid_redirect_uri', 'Redirect URIs must be https, or http on localhost');
  }
  const grants = parsed.data.grant_types ?? ['authorization_code', 'refresh_token'];
  if (grants.some((g) => g !== 'authorization_code' && g !== 'refresh_token')) {
    return fail(400, 'invalid_client_metadata', 'Only authorization_code and refresh_token grants');
  }
  const responses = parsed.data.response_types ?? ['code'];
  if (responses.some((r) => r !== 'code')) {
    return fail(400, 'invalid_client_metadata', 'Only the code response type is supported');
  }

  const clientId = `sbc_${randomToken(18)}`;
  const name = parsed.data.client_name ?? 'MCP client';
  await db.insert(mcpOauthClients).values({ id: clientId, name, redirectUris });
  log.info({ event: 'oauth.client.registered', clientId, clientName: name }, 'OAuth client registered');
  return {
    ok: true,
    value: {
      client_id: clientId,
      client_name: name,
      redirect_uris: redirectUris,
      grant_types: grants,
      response_types: responses,
      token_endpoint_auth_method: 'none',
      client_id_issued_at: Math.floor(now.getTime() / 1000),
    },
  };
}

// ---------------------------------------------------------------------------
// Authorization request
// ---------------------------------------------------------------------------

export interface AuthorizeRequest {
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
}

export type AuthorizeValidation =
  | { ok: true; value: AuthorizeRequest }
  /** Shown on the page: the redirect URI can't be trusted yet. */
  | { ok: false; redirectable: false; message: string }
  /** Sent back to the client's (verified) redirect URI. */
  | { ok: false; redirectable: true; redirectUri: string; error: string; message: string; state: string | null };

/**
 * Checks an authorization request in the RFC 6749 §4.1.2.1 order: client
 * and redirect URI first (failures there must not redirect, or the server
 * becomes an open redirector), then everything else as an error redirect.
 */
export async function validateAuthorizeRequest(
  db: Database,
  params: Record<string, string | undefined>,
  resourceUrl: string,
): Promise<AuthorizeValidation> {
  const clientId = params.client_id;
  if (!clientId) return { ok: false, redirectable: false, message: 'Missing client_id.' };
  const [client] = await db
    .select()
    .from(mcpOauthClients)
    .where(eq(mcpOauthClients.id, clientId))
    .limit(1);
  if (!client) {
    return { ok: false, redirectable: false, message: 'Unknown client. Reconnect from your app.' };
  }
  const redirectUri = params.redirect_uri;
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    return { ok: false, redirectable: false, message: 'The redirect URI is not registered for this client.' };
  }
  const state = params.state ?? null;
  const reject = (error: string, message: string): AuthorizeValidation => ({
    ok: false,
    redirectable: true,
    redirectUri,
    error,
    message,
    state,
  });
  if (params.response_type !== 'code') {
    return reject('unsupported_response_type', 'response_type must be code');
  }
  if (!params.code_challenge || params.code_challenge_method !== 'S256') {
    return reject('invalid_request', 'PKCE with code_challenge_method S256 is required');
  }
  if (!/^[A-Za-z0-9\-_]{43}$/.test(params.code_challenge)) {
    return reject('invalid_request', 'code_challenge is not a base64url SHA-256 digest');
  }
  if (params.resource && trimTrailingSlashes(params.resource) !== resourceUrl) {
    return reject('invalid_target', 'Unknown resource');
  }
  return {
    ok: true,
    value: {
      clientId: client.id,
      clientName: client.name,
      redirectUri,
      codeChallenge: params.code_challenge,
      state,
    },
  };
}

/** `redirect_uri` with OAuth params appended (keeps any existing query). */
export function buildRedirect(redirectUri: string, params: Record<string, string | null>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== null) url.searchParams.set(k, v);
  }
  return url.toString();
}

/**
 * The user clicked Approve: record the grant (the "connected app") and a
 * single-use code bound to it, the redirect URI and the PKCE challenge.
 */
export async function approveAuthorization(
  db: Database,
  input: { userId: string; request: AuthorizeRequest; issuer: string },
  now: Date,
): Promise<string> {
  const [grant] = await db
    .insert(mcpOauthGrants)
    .values({ userId: input.userId, clientId: input.request.clientId })
    .returning({ id: mcpOauthGrants.id });
  if (!grant) throw new Error('Failed to create OAuth grant');
  const code = randomToken();
  await db.insert(mcpOauthCodes).values({
    codeHash: hashToken(code),
    grantId: grant.id,
    redirectUri: input.request.redirectUri,
    codeChallenge: input.request.codeChallenge,
    expiresAt: new Date(now.getTime() + TTL.codeMs),
  });
  log.info(
    {
      event: 'oauth.authorize.approved',
      userId: input.userId,
      clientId: input.request.clientId,
      grantId: grant.id,
    },
    'OAuth authorization approved',
  );
  return buildRedirect(input.request.redirectUri, {
    code,
    state: input.request.state,
    iss: input.issuer,
  });
}

// ---------------------------------------------------------------------------
// Token endpoint
// ---------------------------------------------------------------------------

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

async function issueTokens(db: Database, grantId: string, now: Date): Promise<TokenResponse> {
  const access = randomToken();
  const refresh = randomToken();
  await db.insert(mcpOauthTokens).values([
    {
      tokenHash: hashToken(access),
      grantId,
      kind: 'access',
      expiresAt: new Date(now.getTime() + TTL.accessMs),
    },
    {
      tokenHash: hashToken(refresh),
      grantId,
      kind: 'refresh',
      expiresAt: new Date(now.getTime() + TTL.refreshMs),
    },
  ]);
  return {
    access_token: access,
    token_type: 'Bearer',
    expires_in: Math.floor(TTL.accessMs / 1000),
    refresh_token: refresh,
    scope: SCOPE,
  };
}

async function revokeGrant(db: Database, grantId: string, now: Date, reason: string): Promise<void> {
  await db
    .update(mcpOauthGrants)
    .set({ revokedAt: now })
    .where(and(eq(mcpOauthGrants.id, grantId), isNull(mcpOauthGrants.revokedAt)));
  log.warn({ event: 'oauth.grant.revoked', grantId, reason }, 'OAuth grant revoked');
}

async function exchangeCode(db: Database, form: URLSearchParams, now: Date): Promise<Result<TokenResponse>> {
  const code = form.get('code');
  const clientId = form.get('client_id');
  const redirectUri = form.get('redirect_uri');
  const verifier = form.get('code_verifier');
  if (!code || !clientId || !redirectUri || !verifier) {
    return fail(400, 'invalid_request', 'code, client_id, redirect_uri and code_verifier are required');
  }
  const [row] = await db
    .select({
      grantId: mcpOauthCodes.grantId,
      redirectUri: mcpOauthCodes.redirectUri,
      codeChallenge: mcpOauthCodes.codeChallenge,
      expiresAt: mcpOauthCodes.expiresAt,
      usedAt: mcpOauthCodes.usedAt,
      clientId: mcpOauthGrants.clientId,
      revokedAt: mcpOauthGrants.revokedAt,
    })
    .from(mcpOauthCodes)
    .innerJoin(mcpOauthGrants, eq(mcpOauthGrants.id, mcpOauthCodes.grantId))
    .where(eq(mcpOauthCodes.codeHash, hashToken(code)))
    .limit(1);
  if (!row) return fail(400, 'invalid_grant', 'Unknown authorization code');
  if (row.usedAt) {
    // RFC 6749 §4.1.2: a replayed code revokes what it already issued.
    await revokeGrant(db, row.grantId, now, 'code_reuse');
    return fail(400, 'invalid_grant', 'Authorization code already used');
  }
  if (row.revokedAt) return fail(400, 'invalid_grant', 'Authorization revoked');
  if (row.expiresAt.getTime() <= now.getTime()) {
    return fail(400, 'invalid_grant', 'Authorization code expired');
  }
  if (row.clientId !== clientId || row.redirectUri !== redirectUri) {
    return fail(400, 'invalid_grant', 'Code was issued to a different client or redirect URI');
  }
  if (!verifyPkceS256(verifier, row.codeChallenge)) {
    return fail(400, 'invalid_grant', 'PKCE verification failed');
  }
  // Claim the code atomically: a concurrent exchange of the same code loses.
  const claimed = await db
    .update(mcpOauthCodes)
    .set({ usedAt: now })
    .where(and(eq(mcpOauthCodes.codeHash, hashToken(code)), isNull(mcpOauthCodes.usedAt)))
    .returning({ grantId: mcpOauthCodes.grantId });
  if (claimed.length === 0) return fail(400, 'invalid_grant', 'Authorization code already used');
  const tokens = await issueTokens(db, row.grantId, now);
  log.info({ event: 'oauth.token.issued', grantId: row.grantId, clientId }, 'OAuth tokens issued');
  return { ok: true, value: tokens };
}

async function refreshTokens(db: Database, form: URLSearchParams, now: Date): Promise<Result<TokenResponse>> {
  const refresh = form.get('refresh_token');
  const clientId = form.get('client_id');
  if (!refresh || !clientId) {
    return fail(400, 'invalid_request', 'refresh_token and client_id are required');
  }
  const hash = hashToken(refresh);
  const [row] = await db
    .select({
      grantId: mcpOauthTokens.grantId,
      expiresAt: mcpOauthTokens.expiresAt,
      tokenRevokedAt: mcpOauthTokens.revokedAt,
      clientId: mcpOauthGrants.clientId,
      grantRevokedAt: mcpOauthGrants.revokedAt,
    })
    .from(mcpOauthTokens)
    .innerJoin(mcpOauthGrants, eq(mcpOauthGrants.id, mcpOauthTokens.grantId))
    .where(and(eq(mcpOauthTokens.tokenHash, hash), eq(mcpOauthTokens.kind, 'refresh')))
    .limit(1);
  if (!row || row.clientId !== clientId) return fail(400, 'invalid_grant', 'Unknown refresh token');
  if (row.grantRevokedAt) return fail(400, 'invalid_grant', 'Authorization revoked');
  if (row.tokenRevokedAt) {
    // A rotated-out refresh token came back: either a client bug or a
    // stolen token. OAuth 2.1 §4.3.1 says revoke the whole grant.
    await revokeGrant(db, row.grantId, now, 'refresh_reuse');
    return fail(400, 'invalid_grant', 'Refresh token already used');
  }
  if (row.expiresAt.getTime() <= now.getTime()) {
    return fail(400, 'invalid_grant', 'Refresh token expired');
  }
  const rotated = await db
    .update(mcpOauthTokens)
    .set({ revokedAt: now })
    .where(and(eq(mcpOauthTokens.tokenHash, hash), isNull(mcpOauthTokens.revokedAt)))
    .returning({ grantId: mcpOauthTokens.grantId });
  if (rotated.length === 0) {
    await revokeGrant(db, row.grantId, now, 'refresh_reuse');
    return fail(400, 'invalid_grant', 'Refresh token already used');
  }
  const tokens = await issueTokens(db, row.grantId, now);
  log.info({ event: 'oauth.token.refreshed', grantId: row.grantId, clientId }, 'OAuth tokens refreshed');
  return { ok: true, value: tokens };
}

export async function exchangeToken(
  db: Database,
  form: URLSearchParams,
  now: Date,
): Promise<Result<TokenResponse>> {
  const grantType = form.get('grant_type');
  if (grantType === 'authorization_code') return exchangeCode(db, form, now);
  if (grantType === 'refresh_token') return refreshTokens(db, form, now);
  return fail(400, 'unsupported_grant_type', 'Use authorization_code or refresh_token');
}

// ---------------------------------------------------------------------------
// Bearer authentication for /api/mcp
// ---------------------------------------------------------------------------

export interface AuthenticatedUser {
  userId: string;
  email: string | null;
  grantId: string;
}

/** How stale `last_used_at` may get before a request rewrites it. */
export const LAST_USED_RESOLUTION_MS = 5 * 60_000;

export async function authenticateAccessToken(
  db: Database,
  token: string,
  now: Date,
): Promise<AuthenticatedUser | null> {
  const [row] = await db
    .select({
      userId: users.id,
      email: users.email,
      grantId: mcpOauthGrants.id,
      expiresAt: mcpOauthTokens.expiresAt,
      tokenRevokedAt: mcpOauthTokens.revokedAt,
      grantRevokedAt: mcpOauthGrants.revokedAt,
    })
    .from(mcpOauthTokens)
    .innerJoin(mcpOauthGrants, eq(mcpOauthGrants.id, mcpOauthTokens.grantId))
    .innerJoin(users, eq(users.id, mcpOauthGrants.userId))
    .where(and(eq(mcpOauthTokens.tokenHash, hashToken(token)), eq(mcpOauthTokens.kind, 'access')))
    .limit(1);
  if (!row || row.tokenRevokedAt || row.grantRevokedAt) return null;
  if (row.expiresAt.getTime() <= now.getTime()) return null;
  // Coarse "last used" for the Connected apps list, written at most every
  // few minutes rather than on every tool call.
  await db
    .update(mcpOauthGrants)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(mcpOauthGrants.id, row.grantId),
        or(
          isNull(mcpOauthGrants.lastUsedAt),
          lt(mcpOauthGrants.lastUsedAt, new Date(now.getTime() - LAST_USED_RESOLUTION_MS)),
        ),
      ),
    );
  return { userId: row.userId, email: row.email, grantId: row.grantId };
}
