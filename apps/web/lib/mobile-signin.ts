/**
 * The part of a mobile sign-in every provider shares, once the provider has
 * said who it is: allowlist, admission gate, user row, bearer token.
 */

import { NextResponse } from 'next/server';
import { child } from '@showbook/observability';
import { db } from '@showbook/db';
import { isRateLimited, restoreLimitsOfNewUser } from '@showbook/api';
import { signInMark } from '@showbook/api/src/subscription';
import { readAllowlistFromEnv, shouldAllowSignIn } from './auth-allowlist';
import { admitSignIn } from './admission';
import { clientIpKey } from './client-ip';
import { EmailTakenError, logEmailTaken } from './email-linking';
import { encodeMobileToken, upsertProviderUser } from './mobile-token';
import { linkedEmail } from './user-by-email';

const log = child({ component: 'web.auth.mobile' });

// Per-IP throttle for the unauthenticated token endpoints: each request costs
// a key check or a call to the provider. 30 a minute is an order of magnitude
// above the legitimate rate (one mint per device per ~30 days).
const RATE_LIMIT = { max: 30, windowMs: 60_000 };

/** A 429 when this address has asked too often, otherwise null. */
export function mobileSignInRateLimit(req: Request): NextResponse | null {
  if (!isRateLimited(`auth.mobile_token:${clientIpKey(req.headers)}`, RATE_LIMIT)) return null;
  log.warn({ event: 'auth.mobile_rate_limited' }, 'Mobile token mint rate-limited');
  return NextResponse.json(
    { error: 'rate_limited' },
    { status: 429, headers: { 'retry-after': '60' } },
  );
}

const serverError = () => NextResponse.json({ error: 'server_error' }, { status: 500 });

export async function completeMobileSignIn(
  identity: Omit<Parameters<typeof upsertProviderUser>[0], 'db'>,
  secret: string,
): Promise<NextResponse> {
  let email: string;
  try {
    email = (await linkedEmail(db, identity)) ?? identity.email;
  } catch (err) {
    log.error({ event: 'auth.mobile_admission_error', err }, 'Account lookup failed');
    return serverError();
  }

  // The allowlist check (same gate as the web sign-in flow)
  const allowed = shouldAllowSignIn({
    email,
    emailVerified: identity.emailVerified,
    ...readAllowlistFromEnv(),
  });
  if (!allowed) {
    log.info({ event: 'auth.mobile_signin_denied' }, 'Mobile sign-in denied by allowlist');
    return NextResponse.json({ error: 'access_denied' }, { status: 403 });
  }

  // Admission gate (same rule as the web sign-in flow): existing accounts
  // always pass, a new one only while the deployment is under
  // SHOWBOOK_MAX_USERS.
  try {
    const admission = await admitSignIn({ db, email });
    if (!admission.admitted) {
      // An account the operator un-approved reads as plain access_denied,
      // like an address that is not on the allowlist.
      return NextResponse.json(
        { error: admission.reason === 'not_approved' ? 'access_denied' : 'at_capacity' },
        { status: 403 },
      );
    }
  } catch (err) {
    log.error({ event: 'auth.mobile_admission_error', err }, 'Admission check failed');
    return serverError();
  }

  let user: Awaited<ReturnType<typeof upsertProviderUser>>;
  try {
    user = await upsertProviderUser({ db, ...identity });
  } catch (err) {
    if (err instanceof EmailTakenError) {
      logEmailTaken(identity.provider);
      return NextResponse.json({ error: 'email_taken' }, { status: 403 });
    }
    log.error({ event: 'auth.mobile_upsert_error', err }, 'Failed to save the signed-in user');
    return serverError();
  }

  // CLAUDE.md prohibits raw PII in logs. Operators correlate via userId.
  if (user.isNewUser) {
    await restoreLimitsOfNewUser(db, user.id);
    log.info({ event: 'auth.user_created', userId: user.id }, 'New user created');
  }
  log.info(
    {
      event: 'auth.mobile_signin',
      userId: user.id,
      provider: identity.provider,
      ...(await signInMark(db, user.id)),
    },
    'Mobile sign-in successful',
  );

  try {
    const token = await encodeMobileToken({
      userId: user.id,
      email: user.email,
      name: user.name,
      image: user.image,
      secret,
    });
    return NextResponse.json({
      token,
      user: { id: user.id, email: user.email, name: user.name, image: user.image },
    });
  } catch (err) {
    log.error({ event: 'auth.mobile_token_mint_error', err }, 'Failed to mint mobile JWT');
    return serverError();
  }
}
