import { NextResponse, type NextRequest } from 'next/server';
import {
  AppleMusicError,
  mintConnectClaim,
  persistAppleMusicToken,
} from '@showbook/api';
import { child } from '@showbook/observability';
import { connectError, identifyConnecting } from '@/lib/apple-music-connect';
import { withRequestLog } from '@/lib/request-log';

export const runtime = 'nodejs';

const PAGE_FAILURES = ['no_answer', 'restarted', 'storefront', 'other'];

const logger = child({ component: 'web.apple-music.connect', provider: 'apple_music' });

/**
 * The connect page's second call, with the Music User Token. On the web it is
 * stored here. From the mobile app it is sealed and handed back, and the app
 * finishes over its own session (`connect-ticket.ts` says why). When Apple's
 * window gave no token, the page sends `failure` instead, for the log.
 */
async function handlePost(req: NextRequest) {
  const who = await identifyConnecting(req);
  if (who instanceof NextResponse) return who;
  const { userToken, failure } = who.body;
  if (typeof failure === 'string' && PAGE_FAILURES.includes(failure)) {
    logger.warn(
      {
        event: 'apple_music.connect.failed',
        reason: `apple_${failure}`,
        userId: who.userId,
        mobile: who.mobile,
      },
      "Apple's sign-in window gave no token",
    );
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (typeof userToken !== 'string' || !userToken || userToken.length > 4096) {
    return connectError('refused', 400);
  }
  if (who.mobile) {
    return NextResponse.json(
      { claim: mintConnectClaim('apple_music', who.userId, userToken) },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }
  try {
    await persistAppleMusicToken(who.userId, userToken);
  } catch (err) {
    const status = err instanceof AppleMusicError ? err.status : null;
    logger.error(
      { err, event: 'apple_music.connect.failed', reason: 'persist', userId: who.userId },
      'Apple Music connect failed',
    );
    return status === 403 ? connectError('refused', 400) : connectError('unavailable', 502);
  }
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}

export const POST = withRequestLog('POST', '/api/apple-music/connect', handlePost);
