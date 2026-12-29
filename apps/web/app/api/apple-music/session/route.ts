import { NextResponse, type NextRequest } from 'next/server';
import { browserDeveloperToken } from '@showbook/api';
import { appOrigin, identifyConnecting } from '@/lib/apple-music-connect';
import { withRequestLog } from '@/lib/request-log';

export const runtime = 'nodejs';

/** The connect page's first call: a developer token for MusicKit. */
async function handlePost(req: NextRequest) {
  const who = await identifyConnecting(req);
  if (who instanceof NextResponse) return who;
  return NextResponse.json(
    { developerToken: browserDeveloperToken(appOrigin()) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export const POST = withRequestLog('POST', '/api/apple-music/session', handlePost);
