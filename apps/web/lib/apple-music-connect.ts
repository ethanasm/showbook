import { NextResponse, type NextRequest } from 'next/server';
import { isRateLimited, readConnectTicket, userHasFeature } from '@showbook/api';
import { child } from '@showbook/observability';
import { auth } from '@/auth';

const logger = child({ component: 'web.apple-music.connect', provider: 'apple_music' });

export type ConnectError =
  | 'session_missing'
  | 'not_enabled'
  | 'refused'
  | 'unavailable';

export function connectError(reason: ConnectError, status: number): NextResponse {
  return NextResponse.json(
    { error: reason },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
}

export interface Connecting {
  userId: string;
  /** From the mobile app: the result goes back to it as a claim. */
  mobile: boolean;
  body: Record<string, unknown>;
}

/**
 * Who a call from the connect page is for: the web session, or the account on
 * the mobile app's ticket. Requires our own Origin, because a session cookie
 * alone doesn't show that our page sent the request.
 */
export async function identifyConnecting(
  req: NextRequest,
): Promise<Connecting | NextResponse> {
  const siteOrigin = appOrigin();
  if (req.headers.get('origin') !== siteOrigin) {
    return connectError('session_missing', 403);
  }
  const parsed: unknown = await req.json().catch(() => null);
  const body =
    parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};

  const mobile = typeof body.ticket === 'string';
  const userId = mobile
    ? readConnectTicket('apple_music', body.ticket as string)
    : (await auth())?.user?.id;
  if (!userId) {
    logger.warn(
      { event: 'apple_music.connect.failed', reason: 'session_missing', mobile },
      'Apple Music connect without a valid session or ticket',
    );
    return connectError('session_missing', 401);
  }
  if (isRateLimited(`apple-music.connect:${userId}`, { max: 20, windowMs: 60_000 })) {
    return connectError('unavailable', 429);
  }
  if (!(await userHasFeature(userId, 'appleMusic'))) {
    return connectError('not_enabled', 403);
  }
  return { userId, mobile, body };
}

/** The origin MusicKit runs on, which is also the only one allowed to call. */
export function appOrigin(): string {
  return new URL(process.env.NEXTAUTH_URL ?? 'http://localhost:3001').origin;
}
