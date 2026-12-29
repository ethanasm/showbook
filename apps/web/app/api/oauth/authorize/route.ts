import { NextResponse } from 'next/server';
import { db } from '@showbook/db';
import { decideAuthorization } from '@showbook/mcp';
import { isDemoUserId } from '@showbook/shared';
import { auth } from '@/auth';
import { isSameOrigin, mcpBaseUrl, parseConsentBody } from '@/lib/mcp-web';
import { withRequestLog } from '@/lib/request-log';

// Approve/deny posted by the /oauth/authorize consent page. Returns
// `{ redirectTo }` for the page to navigate to: a POST→302 to the client's
// redirect URI would be blocked by the CSP's `form-action 'self'`.
// No OPTIONS export on purpose: cross-origin callers never get past preflight.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handlePost(req: Request): Promise<Response> {
  const baseUrl = mcpBaseUrl(req);
  if (!isSameOrigin(req, baseUrl)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: 'Sign in again to continue.' }, { status: 401 });
  }
  if (isDemoUserId(userId)) {
    return NextResponse.json({ error: 'The demo account cannot connect apps.' }, { status: 403 });
  }
  const body = parseConsentBody(await req.json().catch(() => null));
  if (!body) {
    return NextResponse.json({ error: 'Malformed request.' }, { status: 400 });
  }
  return decideAuthorization({ db, baseUrl }, { userId, ...body });
}

export const POST = withRequestLog('POST', '/api/oauth/authorize', handlePost);
