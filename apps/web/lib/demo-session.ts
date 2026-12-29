/**
 * Signs a visitor in to the shared demo account (`packages/api/src/demo.ts`).
 * Used by the sign-in page's "Try the demo" button and, for mobile, by
 * `/api/auth/demo-token`.
 */

import { encode } from 'next-auth/jwt';
import { ensureDemoUser, isRateLimited, type DemoUser } from '@showbook/api';
import { isDemoEnabled } from '@showbook/shared';
import { child } from '@showbook/observability';
import { clientIpKey } from './client-ip';

const log = child({ component: 'web.demo' });

export const DEMO_SESSION_SECONDS = 24 * 60 * 60;

export type DemoEntry =
  | { ok: true; user: DemoUser; secret: string }
  | { ok: false; reason: 'disabled' | 'rate_limited' | 'failed' };

/** Every check before a demo session is minted, then the account itself. */
export async function enterDemo(headers: Headers): Promise<DemoEntry> {
  if (!isDemoEnabled()) return { ok: false, reason: 'disabled' };
  if (isRateLimited(`auth.demo:${clientIpKey(headers)}`, { max: 10, windowMs: 60_000 })) {
    log.warn({ event: 'auth.demo_rate_limited' }, 'Demo sign-in rate-limited');
    return { ok: false, reason: 'rate_limited' };
  }
  // Fail closed: an empty secret would sign a forgeable token.
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) {
    log.error({ event: 'auth.demo_failed', reason: 'no_secret' }, 'AUTH_SECRET is not set');
    return { ok: false, reason: 'failed' };
  }
  try {
    const user = await ensureDemoUser();
    log.info({ event: 'auth.demo_signin', userId: user.id }, 'Demo session started');
    return { ok: true, user, secret };
  } catch (err) {
    log.error({ event: 'auth.demo_failed', reason: 'seed', err }, 'Demo account setup failed');
    return { ok: false, reason: 'failed' };
  }
}

export function sessionCookieName(secure: boolean): string {
  return secure ? '__Secure-authjs.session-token' : 'authjs.session-token';
}

/**
 * The cookie payload has no `sub` on purpose. Auth.js links a Google account
 * to whichever user the current cookie's `sub` names, so with one here a
 * visitor who pressed "Sign in with Google" from inside the demo would have
 * their account attached to the shared demo user. Everything in this app
 * reads `id`.
 */
export async function encodeDemoCookie(args: {
  user: DemoUser;
  secret: string;
  secure: boolean;
}): Promise<string> {
  return encode({
    token: {
      id: args.user.id,
      name: args.user.name,
      email: args.user.email,
      // Auth.js signs the cookie again for 30 days whenever the page asks for
      // the session, so the day has to be in the payload.
      demoUntil: Date.now() + DEMO_SESSION_SECONDS * 1000,
    },
    secret: args.secret,
    salt: sessionCookieName(args.secure),
    maxAge: DEMO_SESSION_SECONDS,
  });
}
