/**
 * Hand-offs between the mobile app and a browser that has no Showbook
 * session. The app signs in natively, so the browser it opens to connect
 * Spotify or Apple Music carries no cookie.
 *
 * 1. The signed-in app asks for a *ticket* and opens the connect page with
 *    it. The ticket says which account is connecting.
 * 2. The page returns to the app with a *claim*: the provider's credential,
 *    sealed for that account.
 * 3. The app hands the claim back over its own signed-in connection, and only
 *    then is anything stored.
 *
 * Step 3 is what makes a leaked or planted link harmless: a claim is only
 * accepted from the account named on the ticket, so nobody can get someone
 * else's music account attached to their own by sending them a link.
 *
 * Both are sealed with TOKEN_KEY (`crypto.ts`), so nothing is stored and the
 * holder can neither read nor change them.
 */

import { decrypt, encrypt } from './crypto';

export type ConnectService = 'spotify' | 'apple_music';

const TTL_MS = 10 * 60 * 1000;

interface Sealed {
  kind: 'ticket' | 'claim';
  service: ConnectService;
  userId: string;
  expiresAt: number;
  credential?: string;
}

function seal(value: Omit<Sealed, 'expiresAt'>): string {
  const payload: Sealed = { ...value, expiresAt: Date.now() + TTL_MS };
  return Buffer.from(encrypt(JSON.stringify(payload)), 'base64').toString('base64url');
}

function open(
  sealed: string,
  kind: Sealed['kind'],
  service: ConnectService,
): Sealed | null {
  let value: Sealed;
  try {
    value = JSON.parse(
      decrypt(Buffer.from(sealed, 'base64url').toString('base64')),
    ) as Sealed;
  } catch {
    return null;
  }
  if (value.kind !== kind || value.service !== service) return null;
  return value.expiresAt > Date.now() ? value : null;
}

export function mintConnectTicket(service: ConnectService, userId: string): string {
  return seal({ kind: 'ticket', service, userId });
}

/** The account a ticket was issued to, or null when it is bad or expired. */
export function readConnectTicket(
  service: ConnectService,
  ticket: string,
): string | null {
  return open(ticket, 'ticket', service)?.userId ?? null;
}

export function mintConnectClaim(
  service: ConnectService,
  userId: string,
  credential: string,
): string {
  return seal({ kind: 'claim', service, userId, credential });
}

/** The credential in a claim, for the account it was sealed for only. */
export function readConnectClaim(
  service: ConnectService,
  userId: string,
  claim: string,
): string | null {
  const value = open(claim, 'claim', service);
  return value && value.userId === userId ? (value.credential ?? null) : null;
}
