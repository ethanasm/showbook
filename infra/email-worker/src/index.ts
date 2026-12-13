/**
 * Showbook inbound email Worker (Cloudflare Email Routing).
 *
 * Email Routing hands every message for the ticket-import mailbox to this
 * Worker. It does one thing: POST the raw message to Showbook's
 * `/api/inbound-email`, signed, and turn the answer into an SMTP outcome.
 * Parsing, extraction and storage all happen in the app, so the Worker has
 * no dependencies and holds no user data.
 *
 * Signature (must match `packages/api/src/inbound-email/signature.ts`, and
 * `inbound-email-worker.test.ts` checks that it does):
 *   HMAC-SHA256(secret, "<unix seconds>.<envelope recipient>.<sha256 hex of body>")
 * sent as hex in `x-showbook-signature`, with `x-showbook-timestamp` and
 * `x-showbook-recipient` beside it.
 *
 * Outcomes:
 *   - Showbook says accept          -> message accepted (also for unknown
 *                                      addresses, so nobody can probe them)
 *   - Showbook says reject + reason -> permanent bounce with that reason
 *   - message over the size limit   -> permanent bounce
 *   - anything else (5xx, timeout)  -> throw; Cloudflare answers the sender
 *                                      with a temporary failure and it retries
 *
 * Nothing about the message is logged except its size and the outcome. The
 * recipient is never logged: the token in it is the address's only secret.
 *
 * Setup: docs/specs/operations/email-forwarding.md
 */

export interface Env {
  /** Full URL of the endpoint, e.g. https://<app host>/api/inbound-email. Secret. */
  INBOUND_URL: string;
  /** Shared with the app's INBOUND_EMAIL_SECRET. Secret. */
  INBOUND_SECRET: string;
  /** Per-message size limit in bytes. Keep at or below the app's cap. */
  MAX_BYTES?: string;
}

/** The parts of Cloudflare's ForwardableEmailMessage this Worker uses. */
export interface InboundMessage {
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  setReject(reason: string): void;
}

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function signRequest(
  secret: string,
  timestamp: string,
  recipient: string,
  body: BufferSource,
): Promise<string> {
  const encoder = new TextEncoder();
  const bodyHash = hex(await crypto.subtle.digest('SHA-256', body));
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return hex(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${recipient}.${bodyHash}`)),
  );
}

export async function handleEmail(message: InboundMessage, env: Env): Promise<void> {
  const maxBytes = Number(env.MAX_BYTES) > 0 ? Number(env.MAX_BYTES) : DEFAULT_MAX_BYTES;
  const tooLarge = `Message too large. The limit is ${Math.floor(maxBytes / (1024 * 1024))} MB.`;
  if (message.rawSize > maxBytes) {
    message.setReject(tooLarge);
    console.log(JSON.stringify({ event: 'inbound.too_large', bytes: message.rawSize }));
    return;
  }

  // `message.raw` can be read once, so buffer it before anything else.
  const body = new Uint8Array(await new Response(message.raw).arrayBuffer());
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await signRequest(env.INBOUND_SECRET, timestamp, message.to, body);

  const response = await fetch(env.INBOUND_URL, {
    method: 'POST',
    headers: {
      'content-type': 'message/rfc822',
      'x-showbook-timestamp': timestamp,
      'x-showbook-recipient': message.to,
      'x-showbook-signature': signature,
    },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (response.status === 413) {
    // The app's cap is lower than this Worker's. Retrying cannot help.
    message.setReject(tooLarge);
    console.log(JSON.stringify({ event: 'inbound.too_large', bytes: body.byteLength }));
    return;
  }
  if (!response.ok) {
    console.log(JSON.stringify({ event: 'inbound.retry', status: response.status, bytes: body.byteLength }));
    throw new Error(`Showbook answered ${response.status}`);
  }

  const answer = (await response.json().catch(() => null)) as
    | { action?: string; reason?: string }
    | null;
  if (answer?.action === 'reject') {
    message.setReject(String(answer.reason ?? 'Message not accepted.').slice(0, 200));
    console.log(JSON.stringify({ event: 'inbound.rejected', bytes: body.byteLength }));
    return;
  }
  if (answer?.action !== 'accept') {
    // A 200 that is not the app's answer: INBOUND_URL points at something
    // else (a login page, a proxy's error page). Treating it as accepted
    // would lose the message without a trace, so have the sender retry.
    console.log(JSON.stringify({ event: 'inbound.bad_answer', status: response.status, bytes: body.byteLength }));
    throw new Error('Showbook gave an answer this Worker does not understand');
  }
  console.log(JSON.stringify({ event: 'inbound.accepted', bytes: body.byteLength }));
}

export default {
  email: handleEmail,
};
