import { db } from '@showbook/db';
import { callerForUser, corsPreflight, handleMcpRequest } from '@showbook/mcp';
import { isEmailAllowed, readAllowlistFromEnv } from '@/lib/auth-allowlist';
import { mcpBaseUrl, requestClientIp } from '@/lib/mcp-web';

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

export { handle as GET, handle as POST, handle as DELETE };

export function OPTIONS(): Response {
  return corsPreflight();
}
