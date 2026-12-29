import { db } from '@showbook/db';
import { callerForUser, corsPreflight, handleMcpRequest } from '@showbook/mcp';
import { isEmailAllowed, readAllowlistFromEnv } from '@/lib/auth-allowlist';
import { mcpBaseUrl, requestClientIp } from '@/lib/mcp-web';
import { withRequestLog } from '@/lib/request-log';

// MCP Streamable HTTP endpoint (stateless, JSON responses). Auth is an
// OAuth bearer token minted by /api/oauth/token; see packages/mcp.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function handle(req: Request): Promise<Response> {
  return handleMcpRequest(req, {
    db,
    baseUrl: mcpBaseUrl(req),
    clientIp: requestClientIp(req),
    isEmailAllowed: (email) => isEmailAllowed(email, readAllowlistFromEnv()),
    makeCaller: callerForUser,
  });
}

export const GET = withRequestLog('GET', '/api/mcp', handle);
export const POST = withRequestLog('POST', '/api/mcp', handle);
export const DELETE = withRequestLog('DELETE', '/api/mcp', handle);

export function OPTIONS(): Response {
  return corsPreflight();
}
