import { NextResponse } from 'next/server';
import { getMediaConfig, getMediaReadUrl, readLocalObject } from '@showbook/api';
import { and, db, eq, mediaAssets } from '@showbook/db';
import { child } from '@showbook/observability';
import { resolveRequestUserId } from '@/lib/request-user';
import { withRequestLog } from '@/lib/request-log';
import { subscriptionRefusal } from '@/lib/subscription-gate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const log = child({ component: 'web.api.media-original' });

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const refuse = (status: number, message: string) =>
  new NextResponse(message, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * The file a photo was uploaded as, to its owner only. The phone app stores
 * just that file, often HEIC, and a browser that can't draw it has to read the
 * bytes to convert them (`components/media/MediaPhoto.tsx`). The signed storage
 * URL won't do for that: another origin is blocked by our CSP and by CORS.
 */
async function handleGet(req: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const userId = await resolveRequestUserId(req, log);
  if (!userId) return refuse(401, 'Unauthorized');
  const refused = await subscriptionRefusal(userId);
  if (refused) return refused;

  const { assetId } = await params;
  if (!UUID.test(assetId)) return refuse(404, 'Not Found');
  const [asset] = await db
    .select({ mediaType: mediaAssets.mediaType, variants: mediaAssets.variants })
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.id, assetId),
        eq(mediaAssets.userId, userId),
        eq(mediaAssets.status, 'ready'),
      ),
    )
    .limit(1);
  const source = asset?.mediaType === 'photo' ? asset.variants?.source : undefined;
  // The type was declared by the uploading client, so only images go out as is.
  if (!source || !getMediaConfig().allowedImageTypes.includes(source.mimeType.toLowerCase())) {
    return refuse(404, 'Not Found');
  }

  try {
    let body: BodyInit;
    if (getMediaConfig().storageMode === 'local') {
      body = new Uint8Array(await readLocalObject(source.key));
    } else {
      const stored = await fetch(await getMediaReadUrl(source.key), {
        cache: 'no-store',
        signal: AbortSignal.timeout(60_000),
      });
      if (!stored.ok || !stored.body) throw new Error(`Storage answered ${stored.status}`);
      body = stored.body;
    }
    return new NextResponse(body, {
      headers: {
        'Content-Type': source.mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    log.error({ err, event: 'media.original.read_failed', assetId, userId }, 'Reading a photo failed');
    return refuse(502, 'Photo unavailable');
  }
}

export const GET = withRequestLog('GET', '/api/media/original/[assetId]', handleGet);
