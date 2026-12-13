/**
 * Request signing between the Email Worker and `POST /api/inbound-email`.
 *
 * The Worker signs `<timestamp>.<recipient>.<sha256 of the raw message>` with
 * the shared secret (HMAC-SHA256, hex). Signing the body hash instead of the
 * body keeps the Worker from holding the message twice. The timestamp bounds
 * replay to five minutes; a replayed message inside that window is caught by
 * the message-key dedup, so it costs nothing.
 *
 * `infra/email-worker/src/index.ts` implements the same scheme with Web
 * Crypto; `inbound-email-worker.test.ts` runs the Worker's signer against
 * this verifier so the two cannot drift apart.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-showbook-signature';
export const TIMESTAMP_HEADER = 'x-showbook-timestamp';
export const RECIPIENT_HEADER = 'x-showbook-recipient';

const MAX_SKEW_SECONDS = 300;

export function signInboundEmail(args: {
  secret: string;
  timestamp: string;
  recipient: string;
  body: Uint8Array;
}): string {
  const bodyHash = createHash('sha256').update(args.body).digest('hex');
  return createHmac('sha256', args.secret)
    .update(`${args.timestamp}.${args.recipient}.${bodyHash}`)
    .digest('hex');
}

export type SignatureFailure = 'missing' | 'stale' | 'mismatch';

/**
 * The checks that need no body: all three headers present, the timestamp
 * inside the window, the signature shaped like one. The endpoint runs this
 * before reading a byte, so a request that was never going to verify does
 * not get megabytes of it buffered first.
 */
export function checkInboundHeaders(args: {
  timestamp: string | null;
  recipient: string | null;
  signature: string | null;
  nowMs?: number;
}): SignatureFailure | null {
  const { timestamp, recipient, signature } = args;
  if (!timestamp || !recipient || !signature) return 'missing';

  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return 'stale';
  const now = (args.nowMs ?? Date.now()) / 1000;
  if (Math.abs(now - seconds) > MAX_SKEW_SECONDS) return 'stale';

  return /^[0-9a-f]{64}$/i.test(signature.trim()) ? null : 'mismatch';
}

/** Returns null when the signature is valid, else why it is not. */
export function verifyInboundSignature(args: {
  secret: string;
  timestamp: string | null;
  recipient: string | null;
  signature: string | null;
  body: Uint8Array;
  nowMs?: number;
}): SignatureFailure | null {
  const headerFailure = checkInboundHeaders(args);
  if (headerFailure) return headerFailure;
  const { timestamp, recipient, signature } = args;
  if (!timestamp || !recipient || !signature) return 'missing';

  const expected = Buffer.from(
    signInboundEmail({ secret: args.secret, timestamp, recipient, body: args.body }),
    'utf8',
  );
  const given = Buffer.from(signature.trim().toLowerCase(), 'utf8');
  if (given.length !== expected.length) return 'mismatch';
  return timingSafeEqual(given, expected) ? null : 'mismatch';
}
