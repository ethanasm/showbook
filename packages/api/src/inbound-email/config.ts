/**
 * Env-driven settings for ticket import by email forwarding, and the shape
 * of a forwarding address.
 *
 * Nothing here names a real domain: the deployment sets
 * `INBOUND_EMAIL_DOMAIN`, and the feature is off (no address is ever handed
 * out, the inbound endpoint answers 404) until both the domain and
 * `INBOUND_EMAIL_SECRET` are set.
 *
 * Two address shapes, because Cloudflare Email Routing only allows a
 * catch-all rule on a zone's apex domain:
 * - `subaddress` (default): `<mailbox>+<token>@<domain>`. One literal routing
 *   rule for `<mailbox>@<domain>` covers every user, which is what makes a
 *   subdomain workable. Needs subaddressing turned on in Email Routing.
 * - `catchall`: `tix-<token>@<domain>`, for a domain whose apex catch-all can
 *   point at the Worker.
 * The parser accepts either shape whatever the mode, so switching modes does
 * not strand addresses users already copied.
 */

import { randomBytes } from 'node:crypto';

export type InboundAddressMode = 'subaddress' | 'catchall';

export interface InboundEmailConfig {
  domain: string;
  secret: string;
  mode: InboundAddressMode;
  mailbox: string;
}

const MIN_SECRET_LENGTH = 32;
const DEFAULT_MAILBOX = 'tickets';
const CATCHALL_PREFIX = 'tix-';
const TOKEN_PATTERN = /^[a-z2-7]{24}$/;
const MAILBOX_PATTERN = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const DOMAIN_PATTERN = /^(?=.{4,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function readPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * The deployment's forwarding setup, or null when it is not (fully)
 * configured. A secret shorter than 32 characters counts as unset: the
 * endpoint would otherwise accept a guessable signature key.
 */
export function inboundEmailConfig(): InboundEmailConfig | null {
  const domain = (process.env.INBOUND_EMAIL_DOMAIN ?? '').trim().toLowerCase();
  const secret = process.env.INBOUND_EMAIL_SECRET ?? '';
  if (!DOMAIN_PATTERN.test(domain) || secret.length < MIN_SECRET_LENGTH) return null;

  const mode: InboundAddressMode =
    process.env.INBOUND_EMAIL_ADDRESS_MODE === 'catchall' ? 'catchall' : 'subaddress';
  const mailboxRaw = (process.env.INBOUND_EMAIL_MAILBOX ?? '').trim().toLowerCase();
  const mailbox = MAILBOX_PATTERN.test(mailboxRaw) ? mailboxRaw : DEFAULT_MAILBOX;
  return { domain, secret, mode, mailbox };
}

/** Messages one user's address will process per UTC day. */
export function inboundEmailsPerDay(): number {
  return readPositiveInt('SHOWBOOK_INBOUND_EMAILS_PER_DAY', 25);
}

/** Largest raw message the inbound endpoint will read, in bytes. */
export function inboundEmailMaxBytes(): number {
  return readPositiveInt('SHOWBOOK_INBOUND_EMAIL_MAX_BYTES', 5 * 1024 * 1024);
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/** 120 random bits as 24 lowercase base32 characters. */
export function generateForwardingToken(): string {
  const bytes = randomBytes(15);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

export function forwardingAddress(token: string, config: InboundEmailConfig): string {
  return config.mode === 'catchall'
    ? `${CATCHALL_PREFIX}${token}@${config.domain}`
    : `${config.mailbox}+${token}@${config.domain}`;
}

/**
 * Pull the token out of an envelope recipient. Returns null for anything that
 * is not one of our address shapes on our domain, so the caller can drop it
 * without a database lookup.
 */
export function parseRecipientToken(
  recipient: string,
  config: InboundEmailConfig,
): string | null {
  const address = recipient.trim().toLowerCase().replace(/^<|>$/g, '');
  const at = address.lastIndexOf('@');
  if (at <= 0) return null;
  if (address.slice(at + 1) !== config.domain) return null;

  const local = address.slice(0, at);
  const plus = local.lastIndexOf('+');
  let candidate = plus >= 0 ? local.slice(plus + 1) : local;
  if (candidate.startsWith(CATCHALL_PREFIX)) candidate = candidate.slice(CATCHALL_PREFIX.length);
  return TOKEN_PATTERN.test(candidate) ? candidate : null;
}
