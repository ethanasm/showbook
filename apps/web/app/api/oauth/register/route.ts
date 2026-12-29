import { db } from '@showbook/db';
import { corsPreflight, handleRegisterRequest } from '@showbook/mcp';
import { mcpBaseUrl, requestClientIp } from '@/lib/mcp-web';
import { withRequestLog } from '@/lib/request-log';

// RFC 7591 dynamic client registration for MCP clients (public clients only).
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function handlePost(req: Request): Promise<Response> {
  return handleRegisterRequest(req, { db, baseUrl: mcpBaseUrl(req), clientIp: requestClientIp(req) });
}

export function OPTIONS(): Response {
  return corsPreflight();
}

export const POST = withRequestLog('POST', '/api/oauth/register', handlePost);
