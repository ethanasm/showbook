/** Paths of the OAuth and MCP endpoints, relative to the app's base URL. */
export const OAUTH_PATHS = {
  mcp: '/api/mcp',
  authorizePage: '/oauth/authorize',
  authorizeApi: '/api/oauth/authorize',
  token: '/api/oauth/token',
  register: '/api/oauth/register',
  protectedResource: '/.well-known/oauth-protected-resource',
  authorizationServer: '/.well-known/oauth-authorization-server',
} as const;

export const TTL = {
  codeMs: 10 * 60_000,
  accessMs: 60 * 60_000,
  refreshMs: 30 * 24 * 60 * 60_000,
} as const;

export const SCOPE = 'showbook';

/**
 * Strips trailing slashes with a linear scan. A `/\/+$/` regex backtracks
 * polynomially on long runs of '/' in caller-controlled input (CodeQL
 * js/polynomial-redos).
 */
export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47 /* '/' */) end--;
  return value.slice(0, end);
}

function trimBase(baseUrl: string): string {
  return trimTrailingSlashes(baseUrl);
}

/** RFC 8414 authorization server metadata. */
export function authorizationServerMetadata(baseUrl: string) {
  const base = trimBase(baseUrl);
  return {
    issuer: base,
    authorization_endpoint: `${base}${OAUTH_PATHS.authorizePage}`,
    token_endpoint: `${base}${OAUTH_PATHS.token}`,
    registration_endpoint: `${base}${OAUTH_PATHS.register}`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [SCOPE],
  };
}

/** RFC 9728 protected resource metadata for `/api/mcp`. */
export function protectedResourceMetadata(baseUrl: string) {
  const base = trimBase(baseUrl);
  return {
    resource: `${base}${OAUTH_PATHS.mcp}`,
    authorization_servers: [base],
    bearer_methods_supported: ['header'],
    scopes_supported: [SCOPE],
    resource_name: 'Showbook',
  };
}

/** The `WWW-Authenticate` value a 401 from `/api/mcp` carries. */
export function wwwAuthenticate(baseUrl: string, error?: 'invalid_token'): string {
  const meta = `${trimBase(baseUrl)}${OAUTH_PATHS.protectedResource}`;
  return error
    ? `Bearer error="${error}", resource_metadata="${meta}"`
    : `Bearer resource_metadata="${meta}"`;
}
