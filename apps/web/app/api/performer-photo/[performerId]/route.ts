import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { db, eq, performers } from '@showbook/db';
import { child } from '@showbook/observability';
import {
  getAttraction,
  searchAttractions,
  selectBestImage,
  resolveWikidataEntity,
  runAsUserId,
  isUserActive,
} from '@showbook/api';
import { recentlyMissed, rememberMiss } from '@/lib/lazy-miss-cache';
import { fetchUpstream, isProxyableUrl } from '@/lib/image-proxy';
import { recoverStaleImage } from '@/lib/performer-photo-recovery';
import { decodeMobileToken } from '@/lib/mobile-token';
import { isEmailAllowed, readAllowlistFromEnv } from '@/lib/auth-allowlist';
import { resolveTrpcSession } from '../../trpc/[trpc]/resolve-session';
import { withRequestLog } from '@/lib/request-log';
import { subscriptionRefusal } from '@/lib/subscription-gate';

const log = child({ component: 'web.api.performer-photo' });

// Mirrors the tRPC handler so the mobile app — which authenticates with a
// Bearer JWT minted via /api/auth/mobile-token rather than a NextAuth cookie
// — can load performer photos through the same lazy-resolving proxy the
// web uses.
const AUTH_SECRET = process.env.AUTH_SECRET;

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

async function lookupTmImage(
  tmAttractionId: string | null,
  name: string,
): Promise<{ imageUrl: string; tmAttractionId: string | null } | null> {
  if (tmAttractionId) {
    const attraction = await getAttraction(tmAttractionId);
    const imageUrl = selectBestImage(attraction?.images);
    if (imageUrl) return { imageUrl, tmAttractionId: null };
  }

  const candidates = await searchAttractions(name);
  const target = normalizeName(name);
  const match = candidates.find((a) => normalizeName(a.name) === target);
  if (match) {
    const imageUrl = selectBestImage(match.images);
    if (imageUrl) {
      return {
        imageUrl,
        tmAttractionId: tmAttractionId ? null : match.id,
      };
    }
  }
  return null;
}

async function persistImage(
  performerId: string,
  imageUrl: string,
  tmAttractionIdToWrite: string | null,
) {
  const updates: Record<string, string> = { imageUrl };
  if (tmAttractionIdToWrite) {
    updates.ticketmasterAttractionId = tmAttractionIdToWrite;
  }
  try {
    await db
      .update(performers)
      .set(updates)
      .where(eq(performers.id, performerId));
  } catch (err) {
    if (tmAttractionIdToWrite) {
      // Conflicting tmAttractionId on the unique index — fall back to image only.
      await db
        .update(performers)
        .set({ imageUrl })
        .where(eq(performers.id, performerId));
      log.warn(
        { err, event: 'performer.photo.persist_image_only', performerId },
        'Persisted image without TM ID due to conflict',
      );
      return;
    }
    throw err;
  }
}

async function handleGet(
  req: Request,
  { params }: { params: Promise<{ performerId: string }> },
) {
  const session = await resolveTrpcSession({
    authHeader: req.headers.get('authorization'),
    secret: AUTH_SECRET,
    decode: decodeMobileToken,
    isUserActive,
    allowlist: readAllowlistFromEnv(),
    isEmailAllowed,
    getCookieSession: async () => {
      const cookieSession = await auth();
      return cookieSession?.user?.id
        ? { user: { id: cookieSession.user.id } }
        : null;
    },
    log,
  });
  if (!session?.user?.id) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  const refused = await subscriptionRefusal(session.user.id);
  if (refused) return refused;
  const { performerId } = await params;
  const [performer] = await db
    .select({
      id: performers.id,
      name: performers.name,
      imageUrl: performers.imageUrl,
      ticketmasterAttractionId: performers.ticketmasterAttractionId,
      wikidataQid: performers.wikidataQid,
    })
    .from(performers)
    .where(eq(performers.id, performerId))
    .limit(1);

  if (!performer) {
    return new NextResponse('Not Found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  let imageUrl = performer.imageUrl;
  let tmIdToPersist: string | null = null;
  let isFresh = false;

  // Lazy resolve when nothing is stored. Self-heals performers created via
  // Gmail / manual add / setlist.fm imports that didn't carry a TM image,
  // without waiting for the daily backfill cron. Theatre cast carry a
  // Wikidata QID but no TM id, so try Wikidata's P18 headshot first for
  // those; everyone else falls through to the TM lookup.
  if (!imageUrl && performer.wikidataQid) {
    try {
      const { imageUrl: wdImage } = await resolveWikidataEntity(
        performer.wikidataQid,
      );
      if (wdImage) {
        imageUrl = wdImage;
        isFresh = true;
      }
    } catch (err) {
      log.warn(
        { err, event: 'performer.photo.lazy_resolve_failed', performerId, source: 'wikidata' },
        'Lazy Wikidata performer image resolve failed',
      );
    }
  }
  const missKey = `performer:${performerId}`;
  if (!imageUrl && !recentlyMissed(missKey)) {
    try {
      // As the signed-in user, so the Ticketmaster calls come out of their
      // daily share rather than the deployment's unmetered background use.
      const resolved = await runAsUserId(session.user.id, () =>
        lookupTmImage(performer.ticketmasterAttractionId, performer.name),
      );
      if (resolved) {
        imageUrl = resolved.imageUrl;
        tmIdToPersist = resolved.tmAttractionId;
        isFresh = true;
      } else {
        rememberMiss(missKey);
      }
    } catch (err) {
      log.warn(
        { err, event: 'performer.photo.lazy_resolve_failed', performerId },
        'Lazy performer image resolve failed',
      );
    }
  }

  if (!imageUrl) {
    return new NextResponse('Not Found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  // SSRF guard: `performers.imageUrl` is populated from
  // `performerInputSchema.imageUrl` (user input via `shows.create`)
  // and from `selectBestImage(attraction.images)` enrichment. The
  // legitimate value is always a TM CDN URL; refusing anything else
  // here blocks an attacker from steering this server-side fetch at
  // internal services. Performers are global rows, so a poisoned
  // imageUrl would be reachable by any authenticated user.
  if (!isProxyableUrl(imageUrl)) {
    log.warn(
      {
        event: 'performer.photo.proxy.host_not_allowed',
        performerId,
        photoHost: (() => {
          try {
            return new URL(imageUrl).hostname;
          } catch {
            return null;
          }
        })(),
      },
      'Refusing to proxy a performer imageUrl whose host is not in the allowlist',
    );
    return new NextResponse('Photo unavailable', {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  let { upstream, contentType, ok, refusedRedirectHost } =
    await fetchUpstream(imageUrl);

  // Stale-URL recovery: if a stored URL no longer serves, try a fresh URL
  // from Wikidata (when the row has a QID) and then Ticketmaster before
  // giving up. Wikidata goes first so a broken Commons headshot heals to a
  // new Commons URL instead of being replaced by a same-named TM image.
  if (!ok && !isFresh) {
    log.info(
      {
        event: 'performer.photo.refresh_attempt',
        performerId,
        upstreamStatus: upstream.status,
      },
      'Refreshing stale performer image URL',
    );
    const staleUrl = imageUrl;
    const recovered = await recoverStaleImage(staleUrl, performer.wikidataQid, {
      resolveWikidataImage: async (qid) =>
        (await resolveWikidataEntity(qid)).imageUrl,
      lookupTmImage: () =>
        runAsUserId(session.user.id, () =>
          lookupTmImage(performer.ticketmasterAttractionId, performer.name),
        ),
      onSourceError: (source, err) =>
        log.warn(
          { err, event: 'performer.photo.refresh_failed', performerId, source },
          'Performer image refresh failed',
        ),
    });
    if (recovered) {
      ({ upstream, contentType, ok, refusedRedirectHost } = recovered.result);
      imageUrl = recovered.imageUrl;
      tmIdToPersist = recovered.tmAttractionId;
      isFresh = true;
    }
  }

  if (!ok || !upstream.body) {
    if (refusedRedirectHost !== undefined) {
      log.warn(
        {
          event: 'performer.photo.proxy.redirect_not_allowed',
          performerId,
          redirectHost: refusedRedirectHost || null,
          upstreamStatus: upstream.status,
        },
        'Upstream redirected to a host outside ALLOWED_REDIRECT_HOSTS',
      );
    } else {
      log.warn(
        {
          event: 'performer.photo.proxy.upstream_error',
          performerId,
          imageUrl,
          upstreamStatus: upstream.status,
          upstreamContentType: contentType,
        },
        'Performer image fetch failed; serving 502 fallback',
      );
    }
    return new NextResponse('Upstream error', {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  if (isFresh && imageUrl !== performer.imageUrl) {
    try {
      await persistImage(performerId, imageUrl, tmIdToPersist);
      log.info(
        { event: 'performer.photo.persisted', performerId },
        'Persisted resolved performer image URL',
      );
    } catch (err) {
      log.warn(
        { err, event: 'performer.photo.persist_failed', performerId },
        'Failed to persist performer image URL',
      );
    }
  }

  return new NextResponse(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  });
}

export const GET = withRequestLog('GET', '/api/performer-photo/[performerId]', handleGet);
