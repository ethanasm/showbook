/**
 * The mobile app's way into the demo account.
 *
 *   POST  200 { token, user }, the same shape as /api/auth/mobile-token.
 *         404 { error: 'demo_disabled' }, 429 { error: 'rate_limited' },
 *         500 { error: 'server_error' }
 */

import { NextResponse } from 'next/server';
import { DEMO_SESSION_SECONDS, enterDemo } from '@/lib/demo-session';
import { encodeMobileToken } from '@/lib/mobile-token';
import { withRequestLog } from '@/lib/request-log';

export const runtime = 'nodejs';

async function handlePost(req: Request) {
  const entry = await enterDemo(req.headers);
  if (!entry.ok) {
    if (entry.reason === 'disabled') return NextResponse.json({ error: 'demo_disabled' }, { status: 404 });
    if (entry.reason === 'rate_limited') {
      return NextResponse.json(
        { error: 'rate_limited' },
        { status: 429, headers: { 'retry-after': '60' } },
      );
    }
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }
  const { user, secret } = entry;
  const token = await encodeMobileToken({
    userId: user.id,
    email: user.email,
    name: user.name,
    image: user.image,
    secret,
    maxAgeSeconds: DEMO_SESSION_SECONDS,
  });
  return NextResponse.json({
    token,
    user: { id: user.id, email: user.email, name: user.name, image: user.image },
  });
}

export const POST = withRequestLog('POST', '/api/auth/demo-token', handlePost);
