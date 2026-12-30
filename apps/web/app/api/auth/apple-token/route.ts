/**
 * POST /api/auth/apple-token
 *
 * The iPhone app's Sign in with Apple: exchanges the one-time code from the
 * system sheet for a Showbook session. Body `{ code, name? }`; Apple gives the
 * name to the app, once, and never to the server.
 *
 * Returns the same shapes as /api/auth/mobile-token, plus
 *   404 { error: 'apple_disabled' }   the APPLE_* variables are not set
 *   401 { error: 'invalid_token' }    Apple refused the code
 */

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { child } from '@showbook/observability';
import {
  AppleCodeRejectedError,
  appleConfig,
  exchangeAppleAppCode,
  saveAppleToken,
} from '@showbook/api';
import { completeMobileSignIn, mobileSignInRateLimit } from '@/lib/mobile-signin';
import { withRequestLog } from '@/lib/request-log';

export const runtime = 'nodejs';

const log = child({ component: 'web.auth.mobile' });

const Body = z.object({
  code: z.string().min(10).max(2_000),
  name: z.string().trim().max(200).nullish(),
});

async function handlePost(req: Request) {
  const limited = mobileSignInRateLimit(req);
  if (limited) return limited;

  const config = appleConfig();
  if (!config) return NextResponse.json({ error: 'apple_disabled' }, { status: 404 });
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    log.error({ event: 'auth.mobile_config_error' }, 'AUTH_SECRET is not set');
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }

  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'bad_request' }, { status: 400 });

  let apple: Awaited<ReturnType<typeof exchangeAppleAppCode>>;
  try {
    apple = await exchangeAppleAppCode(config, body.data.code);
  } catch (err) {
    if (err instanceof AppleCodeRejectedError) {
      log.warn({ event: 'auth.mobile_token_invalid', provider: 'apple' }, 'Apple refused the code');
      return NextResponse.json({ error: 'invalid_token' }, { status: 401 });
    }
    log.error({ event: 'auth.apple_exchange_failed', err }, 'Apple code exchange failed');
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }

  const response = await completeMobileSignIn(
    {
      provider: 'apple',
      providerAccountId: apple.sub,
      email: apple.email,
      emailVerified: apple.emailVerified,
      linkByEmail: apple.emailVerified,
      name: body.data.name || null,
      image: null,
    },
    secret,
  );
  if (response.ok) {
    await saveAppleToken({
      sub: apple.sub,
      clientId: config.appClientId,
      token: apple.refreshToken,
    });
  }
  return response;
}

export const POST = withRequestLog('POST', '/api/auth/apple-token', handlePost);
