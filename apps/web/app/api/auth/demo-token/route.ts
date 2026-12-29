/**
 * The mobile app's way into the demo account.
 *
 *   GET   200 { enabled: true } | 404. The sign-in screen asks before it
 *         shows "Try the demo", so the button follows the server's switch.
 *   POST  200 { token, user }, the same shape as /api/auth/mobile-token.
 *         404 { error: 'demo_disabled' }, 429 { error: 'rate_limited' },
 *         500 { error: 'server_error' }
 */

import { NextResponse } from 'next/server';
import { isDemoEnabled } from '@showbook/shared';
import { DEMO_SESSION_SECONDS, enterDemo } from '@/lib/demo-session';
import { encodeMobileToken } from '@/lib/mobile-token';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DISABLED = { error: 'demo_disabled' };

export function GET() {
  return isDemoEnabled()
    ? NextResponse.json({ enabled: true })
    : NextResponse.json(DISABLED, { status: 404 });
}

export async function POST(req: Request) {
  const entry = await enterDemo(req.headers);
  if (!entry.ok) {
    if (entry.reason === 'disabled') return NextResponse.json(DISABLED, { status: 404 });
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
