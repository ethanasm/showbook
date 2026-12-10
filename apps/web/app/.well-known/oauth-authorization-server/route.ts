import { authorizationServerMetadataResponse, corsPreflight } from '@showbook/mcp';
import { mcpBaseUrl } from '@/lib/mcp-web';

// RFC 8414 authorization server metadata for MCP clients.
export const dynamic = 'force-dynamic';

export function GET(req: Request): Response {
  return authorizationServerMetadataResponse({ baseUrl: mcpBaseUrl(req) });
}

export function OPTIONS(): Response {
  return corsPreflight();
}
