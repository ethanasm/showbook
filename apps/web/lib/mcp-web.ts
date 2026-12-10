// Request plumbing for the MCP server routes (`/api/mcp`, `/api/oauth/*`,
// `/.well-known/oauth-*`, the `/oauth/authorize` consent page). The OAuth
// and MCP logic itself lives in `@showbook/mcp`; this file only adapts
// Next.js requests to it.

/**
 * Public origin used as the OAuth issuer and MCP resource URL. Behind the
 * Cloudflare Tunnel the request URL is the loopback address, so
 * `NEXTAUTH_URL` (already required in prod) wins over the request origin.
 */
export function mcpBaseUrl(
  req: Request,
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = env.NEXTAUTH_URL?.trim();
  const base = configured || new URL(req.url).origin;
  return base.replace(/\/+$/, '');
}

/** Same precedence as the tRPC route: Cloudflare, then proxy headers. */
export function requestClientIp(req: Request): string | null {
  const h = req.headers;
  const direct = h.get('cf-connecting-ip') ?? h.get('x-real-ip');
  if (direct) return direct;
  const first = h.get('x-forwarded-for')?.split(',')[0]?.trim();
  return first || null;
}

/**
 * The consent POST carries the session cookie, so it must come from our
 * own page. SameSite=Lax already keeps the cookie off cross-site POSTs;
 * this is the second check.
 */
export function isSameOrigin(req: Request, baseUrl: string): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(baseUrl).origin;
  } catch {
    return false;
  }
}

/**
 * Post-sign-in destination from `?callbackUrl=`. Only same-site paths are
 * honoured; anything else (absolute URLs, `//host`, `/\host`) falls back
 * to `/home` so sign-in can't be used as an open redirect.
 */
export function safeCallbackPath(raw: string | string[] | null | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !value.startsWith('/')) return '/home';
  if (value.startsWith('//') || value.startsWith('/\\')) return '/home';
  if (/[\u0000-\u001f]/.test(value)) return '/home';
  return value;
}

/** Next.js `searchParams` → the flat string map the OAuth layer expects. */
export function flattenSearchParams(
  sp: Record<string, string | string[] | undefined>,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(sp)) {
    out[key] = Array.isArray(value) ? value[0] : value;
  }
  return out;
}

export interface ConsentBody {
  params: Record<string, string | undefined>;
  approve: boolean;
}

/** Validates the JSON body the consent page posts to `/api/oauth/authorize`. */
export function parseConsentBody(body: unknown): ConsentBody | null {
  if (!body || typeof body !== 'object') return null;
  const { params, approve } = body as { params?: unknown; approve?: unknown };
  if (typeof approve !== 'boolean') return null;
  if (!params || typeof params !== 'object' || Array.isArray(params)) return null;
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value;
    else if (value !== undefined && value !== null) return null;
  }
  return { params: out, approve };
}
