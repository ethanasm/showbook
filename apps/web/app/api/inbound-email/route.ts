import { handleInboundEmail } from '@/lib/inbound-email';
import { withRequestLog } from '@/lib/request-log';

// Groq extraction can take a few seconds per message, plus a PDF pass.
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/** Inbound mail from the Cloudflare Email Worker. See `lib/inbound-email.ts`. */
async function handlePost(request: Request): Promise<Response> {
  return handleInboundEmail(request);
}

export const POST = withRequestLog('POST', '/api/inbound-email', handlePost);
