import { NextResponse } from "next/server";
import { child } from "@showbook/observability";
import { buildAccountExport } from "@/lib/build-account-export";
import { resolveRequestUserId } from "@/lib/request-user";
import { withRequestLog } from "@/lib/request-log";

const log = child({ component: "api.account.export" });

/**
 * GET /api/account/export
 *
 * GDPR Art. 20 / CCPA §1798.100 portability — returns the authenticated
 * user's data as a JSON download (`buildAccountExport`). Tokens and other
 * secrets are left out, and so are the photo and video files themselves.
 *
 * The web Settings page links here with its cookie; the mobile app's
 * "Download your data" sends its Bearer token.
 *
 * Implemented as a REST endpoint rather than tRPC because tRPC wraps
 * the payload in superjson + envelope metadata that bloats the
 * download and prevents the browser's native `Save as…` flow.
 */

// REST routes that touch the DB must be node-runtime (postgres-js is
// not edge-compatible).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleGet(request: Request) {
  const userId = await resolveRequestUserId(request, log);
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const payload = await buildAccountExport(userId);

  log.info(
    {
      event: "account.export.requested",
      userId,
      rowCounts: {
        shows: payload.shows.length,
        media: payload.media.length,
        venueFollows: payload.venueFollows.length,
        performerFollows: payload.performerFollows.length,
        regions: payload.regions.length,
        // Left out of the file for an account without Spotify.
        playlists: (payload.spotifyPlaylists ?? []).length + payload.appleMusicPlaylists.length,
      },
    },
    "Account export served",
  );

  const ymd = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="showbook-export-${userId}-${ymd}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = withRequestLog("GET", "/api/account/export", handleGet);
