import { handleInboundEmail } from '@/lib/inbound-email';

// Groq extraction can take a few seconds per message, plus a PDF pass.
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/** Inbound mail from the Cloudflare Email Worker. See `lib/inbound-email.ts`. */
export async function POST(request: Request): Promise<Response> {
  return handleInboundEmail(request);
}
