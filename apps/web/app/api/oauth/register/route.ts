import { db } from '@showbook/db';
import { corsPreflight, handleRegisterRequest } from '@showbook/mcp';
import { mcpBaseUrl, requestClientIp } from '@/lib/mcp-web';

// RFC 7591 dynamic client registration for MCP clients (public clients only).
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(req: Request): Promise<Response> {
  return handleRegisterRequest(req, { db, baseUrl: mcpBaseUrl(req), clientIp: requestClientIp(req) });
}

export function OPTIONS(): Response {
  return corsPreflight();
}
