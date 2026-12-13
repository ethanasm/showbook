import {
  InboundRetryError,
  checkInboundHeaders,
  inboundEmailConfig,
  inboundEmailMaxBytes,
  processInboundEmail,
  verifyInboundSignature,
  RECIPIENT_HEADER,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
} from '@showbook/api';
import { child } from '@showbook/observability';
import { drainCapped } from './drain-capped';

const log = child({ component: 'web.inbound_email' });

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Inbound mail for ticket import by email forwarding.
 *
 * Called by the Cloudflare Email Worker in `infra/email-worker`, never by a
 * browser. The body is the raw MIME message; the envelope recipient, a
 * timestamp and an HMAC over all three ride in headers (scheme in
 * `packages/api/src/inbound-email/signature.ts`).
 *
 * Responses the Worker acts on:
 * - 200 `{ action: 'accept' }`: done, including when the address is unknown,
 *   was rotated, or the message was a duplicate. An unknown address must be
 *   indistinguishable from a real one, so the address space cannot be probed.
 * - 200 `{ action: 'reject', reason }`: bounce with this text. Only for a
 *   real address that is over a daily limit, so a person forwarding by hand
 *   finds out why nothing arrived.
 * - 413: the message is over the size cap; the Worker bounces it.
 * - 503: the LLM provider is down; nothing was recorded, deliver it again.
 * - 401 / 404 / 5xx: the Worker raises, the sending server gets a
 *   temporary failure and retries later.
 *
 * The message is held in memory for this request only. It is never logged
 * and never stored; neither is the recipient, whose token is the secret.
 */
export async function handleInboundEmail(
  request: Request,
  process: typeof processInboundEmail = processInboundEmail,
): Promise<Response> {
  const config = inboundEmailConfig();
  if (!config) {
    // Feature off on this deployment. Self-hosters who never set the env
    // vars should not expose a signature oracle.
    return json({ error: 'Not found' }, 404);
  }

  // Headers first. A request with no signature, or a stale one, is turned
  // away before any of its body is read.
  const recipient = request.headers.get(RECIPIENT_HEADER);
  const timestamp = request.headers.get(TIMESTAMP_HEADER);
  const signature = request.headers.get(SIGNATURE_HEADER);
  const headerFailure = checkInboundHeaders({ timestamp, recipient, signature });
  if (headerFailure || !recipient) {
    log.warn(
      { event: 'inbound_email.unauthorized', reason: headerFailure ?? 'missing' },
      'Inbound email signature rejected',
    );
    return json({ error: 'Unauthorized' }, 401);
  }

  const maxBytes = inboundEmailMaxBytes();
  const drained = await drainCapped(request.body, maxBytes, { stopOnOverflow: true });
  if (drained.readFailed) {
    log.warn(
      { event: 'inbound_email.read_failed', err: drained.readFailed },
      'Inbound email body read failed',
    );
    return json({ error: 'Body read failed' }, 400);
  }
  if (drained.overflowed) {
    log.warn({ event: 'inbound_email.too_large', maxBytes }, 'Inbound email over the size cap');
    return json({ error: 'Message too large' }, 413);
  }

  const failure = verifyInboundSignature({
    secret: config.secret,
    timestamp,
    recipient,
    signature,
    body: drained.body,
  });
  if (failure) {
    log.warn(
      { event: 'inbound_email.unauthorized', reason: failure },
      'Inbound email signature rejected',
    );
    return json({ error: 'Unauthorized' }, 401);
  }

  if (drained.body.byteLength === 0) {
    return json({ action: 'accept' }, 200);
  }

  try {
    const result = await process({ recipient, raw: drained.body });
    return result.reject
      ? json({ action: 'reject', reason: result.reject }, 200)
      : json({ action: 'accept' }, 200);
  } catch (err) {
    if (err instanceof InboundRetryError) {
      // Already logged where it happened (`inbound_email.extract_retry`).
      return Response.json(
        { error: 'Try again later' },
        { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '300' } },
      );
    }
    log.error({ event: 'inbound_email.failed', err }, 'Inbound email processing failed');
    return json({ error: 'Processing failed' }, 500);
  }
}
