import { corsPreflight, protectedResourceMetadataResponse } from '@showbook/mcp';
import { mcpBaseUrl } from '@/lib/mcp-web';

// RFC 9728 protected resource metadata. Clients may request it bare or with
// the resource path appended (`/.well-known/oauth-protected-resource/api/mcp`);
// there is one resource, so both get the same document.
export const dynamic = 'force-dynamic';

export function GET(req: Request): Response {
  return protectedResourceMetadataResponse({ baseUrl: mcpBaseUrl(req) });
}

export function OPTIONS(): Response {
  return corsPreflight();
}
