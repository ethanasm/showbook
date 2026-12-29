import { db } from '@showbook/db';
import { corsPreflight, handleTokenRequest } from '@showbook/mcp';
import { mcpBaseUrl, requestClientIp } from '@/lib/mcp-web';
import { withRequestLog } from '@/lib/request-log';

// OAuth token endpoint: authorization_code (PKCE) and refresh_token grants.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function handlePost(req: Request): Promise<Response> {
  return handleTokenRequest(req, { db, baseUrl: mcpBaseUrl(req), clientIp: requestClientIp(req) });
}

export function OPTIONS(): Response {
  return corsPreflight();
}

export const POST = withRequestLog('POST', '/api/oauth/token', handlePost);
