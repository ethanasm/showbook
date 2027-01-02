import { readFeed } from '@showbook/api';
import { db } from '@showbook/db';
import { withRequestLog } from '@/lib/request-log';

/** A private calendar, for a calendar app. The address is the only key, so it is never logged. */
async function handleGet(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const calendar = await readFeed(db, token.replace(/\.ics$/, ''));
  const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' };
  if (calendar === null) return new Response('Not found', { status: 404, headers });
  return new Response(calendar, { headers: { ...headers, 'Content-Type': 'text/calendar; charset=utf-8' } });
}

export const GET = withRequestLog('GET', '/api/calendar/[token]', handleGet);
