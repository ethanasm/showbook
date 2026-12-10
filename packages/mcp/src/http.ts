import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { isRateLimited } from '@showbook/api';
import type { Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { createShowbookMcpServer } from './server';
import type { ShowbookCaller } from './tool';
import {
  OAUTH_PATHS,
  authorizationServerMetadata,
  protectedResourceMetadata,
  trimTrailingSlashes,
  wwwAuthenticate,
} from './oauth/metadata';
import {
  approveAuthorization,
  authenticateAccessToken,
  buildRedirect,
  exchangeToken,
  registerClient,
  validateAuthorizeRequest,
} from './oauth/store';

const log = child({ component: 'mcp.http' });

export interface HttpDeps {
  db: Database;
  /** Public origin of the app, e.g. https://showbook.example.com. */
  baseUrl: string;
  now?: () => Date;
  clientIp?: string | null;
}

export const PUBLIC_LIMITS = {
  register: { max: 10, windowMs: 60 * 60_000 },
  token: { max: 30, windowMs: 60_000 },
} as const;

/**
 * Metadata, registration and token endpoints are called by MCP clients,
 * some of them browser-based (MCP Inspector). They never read cookies, so
 * a wildcard origin is safe.
 */
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
      ...headers,
    },
  });
}

export function corsPreflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

function baseOf(deps: HttpDeps): string {
  return trimTrailingSlashes(deps.baseUrl);
}

export function authorizationServerMetadataResponse(deps: Pick<HttpDeps, 'baseUrl'>): Response {
  return json(authorizationServerMetadata(deps.baseUrl), 200, { 'Cache-Control': 'max-age=3600' });
}

export function protectedResourceMetadataResponse(deps: Pick<HttpDeps, 'baseUrl'>): Response {
  return json(protectedResourceMetadata(deps.baseUrl), 200, { 'Cache-Control': 'max-age=3600' });
}

function ipKey(deps: HttpDeps): string {
  return deps.clientIp ?? 'unknown';
}

export async function handleRegisterRequest(req: Request, deps: HttpDeps): Promise<Response> {
  if (isRateLimited(`oauth.register:${ipKey(deps)}`, PUBLIC_LIMITS.register)) {
    log.warn({ event: 'oauth.register.rate_limited' }, 'Client registration rate limited');
    return json({ error: 'slow_down', error_description: 'Too many registrations' }, 429);
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_client_metadata', error_description: 'Body must be JSON' }, 400);
  }
  const result = await registerClient(deps.db, body, (deps.now ?? (() => new Date()))());
  if (!result.ok) {
    const { status, ...error } = result.error;
    return json(error, status);
  }
  return json(result.value, 201);
}

export async function handleTokenRequest(req: Request, deps: HttpDeps): Promise<Response> {
  if (isRateLimited(`oauth.token:${ipKey(deps)}`, PUBLIC_LIMITS.token)) {
    log.warn({ event: 'oauth.token.rate_limited' }, 'Token endpoint rate limited');
    return json({ error: 'slow_down', error_description: 'Too many token requests' }, 429);
  }
  let form: URLSearchParams;
  try {
    form = new URLSearchParams(await req.text());
  } catch {
    return json({ error: 'invalid_request', error_description: 'Unreadable body' }, 400);
  }
  const result = await exchangeToken(deps.db, form, (deps.now ?? (() => new Date()))());
  if (!result.ok) {
    const { status, ...error } = result.error;
    log.warn(
      { event: 'oauth.token.rejected', reason: error.error, grantType: form.get('grant_type') },
      'Token request rejected',
    );
    return json(error, status);
  }
  return json(result.value);
}

/**
 * The consent page's Approve / Deny. Returns where the browser goes next as
 * JSON rather than a 302: the site CSP's `form-action 'self'` also governs
 * redirects after a form POST, so the page navigates itself instead.
 */
export async function decideAuthorization(
  deps: HttpDeps,
  input: { userId: string; params: Record<string, string | undefined>; approve: boolean },
): Promise<Response> {
  const base = baseOf(deps);
  const checked = await validateAuthorizeRequest(deps.db, input.params, `${base}${OAUTH_PATHS.mcp}`);
  if (!checked.ok) {
    if (!checked.redirectable) return json({ error: checked.message }, 400);
    return json({
      redirectTo: buildRedirect(checked.redirectUri, {
        error: checked.error,
        error_description: checked.message,
        state: checked.state,
      }),
    });
  }
  if (!input.approve) {
    log.info(
      { event: 'oauth.authorize.denied', userId: input.userId, clientId: checked.value.clientId },
      'OAuth authorization denied',
    );
    return json({
      redirectTo: buildRedirect(checked.value.redirectUri, {
        error: 'access_denied',
        state: checked.value.state,
        iss: base,
      }),
    });
  }
  const redirectTo = await approveAuthorization(
    deps.db,
    { userId: input.userId, request: checked.value, issuer: base },
    (deps.now ?? (() => new Date()))(),
  );
  return json({ redirectTo });
}

export interface McpHttpDeps extends HttpDeps {
  /** Same allowlist the web sign-in and JWT callback enforce. */
  isEmailAllowed: (email: string | null) => boolean;
  makeCaller: (userId: string) => ShowbookCaller;
}

function unauthorized(deps: HttpDeps, error?: 'invalid_token'): Response {
  return json(
    { error: error ?? 'unauthorized', error_description: 'Sign in to Showbook to use this server' },
    401,
    { 'WWW-Authenticate': wwwAuthenticate(deps.baseUrl, error) },
  );
}

/**
 * `/api/mcp`: authenticate the bearer token, then hand the request to a
 * fresh stateless MCP server bound to that user. Stateless means no MCP
 * session id and no server-side state between requests, which suits a
 * single Next.js process and needs no sticky routing.
 */
export async function handleMcpRequest(req: Request, deps: McpHttpDeps): Promise<Response> {
  const now = (deps.now ?? (() => new Date()))();
  const header = req.headers.get('authorization');
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  if (!match) return unauthorized(deps);
  const user = await authenticateAccessToken(deps.db, match[1]!, now);
  if (!user) {
    log.warn({ event: 'mcp.request.unauthorized', reason: 'invalid_token' }, 'MCP bearer rejected');
    return unauthorized(deps, 'invalid_token');
  }
  if (!deps.isEmailAllowed(user.email)) {
    log.warn(
      { event: 'mcp.request.unauthorized', reason: 'not_allowlisted', userId: user.userId },
      'MCP user no longer allowlisted',
    );
    return unauthorized(deps, 'invalid_token');
  }

  const server = createShowbookMcpServer({
    caller: deps.makeCaller(user.userId),
    userId: user.userId,
    now: deps.now ?? (() => new Date()),
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    await server.close();
  }
}
