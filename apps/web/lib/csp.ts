/**
 * Content-Security-Policy directive builders shared by `next.config.ts`
 * and unit tests.
 */

export interface CspOptions {
  isDev: boolean;
  /** Optional custom R2 public URL (e.g. `https://media.example.com`). */
  r2PublicUrl?: string;
}

function parseHttpsOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

export function buildCspDirectives({ isDev, r2PublicUrl }: CspOptions): string {
  // Next.js dev server uses a WebSocket for HMR; the prod build doesn't,
  // so we only widen `connect-src` to include ws/wss in dev.
  const devConnect = isDev ? " ws: wss:" : "";

  const mediaOrigins = [
    "'self'",
    "data:",
    // Local video metadata probing (`URL.createObjectURL`) and upload previews.
    "blob:",
    // Uploaded MP4 clips served from presigned Cloudflare R2 URLs.
    "https://*.r2.cloudflarestorage.com",
    // Spotify previews (`p.scdn.co`), Apple Music CDN (`mzstatic.com`),
    // and iTunes preview fallback (`audio-ssl.itunes.apple.com`).
    "https://*.scdn.co",
    "https://*.mzstatic.com",
    "https://*.itunes.apple.com",
  ];
  const r2Origin = parseHttpsOrigin(r2PublicUrl);
  if (r2Origin && !mediaOrigins.includes(r2Origin)) {
    mediaOrigins.push(r2Origin);
  }

  return [
    "default-src 'self'",
    // Inline scripts remain permitted; Next 15's RSC + prefetch streams
    // require it. `https:` covers next/script `strategy="beforeInteractive"`
    // and the LangFuse / Spotify analytics shims if/when they ship.
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https:",
    // Leaflet, dnd-kit, and Next.js itself inject inline styles. Tightening
    // requires the same nonce work as script-src.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    `media-src ${mediaOrigins.join(" ")}`,
    "font-src 'self' data:",
    // tRPC + NextAuth talk to self; Spotify / setlist.fm / Ticketmaster /
    // Resend / Groq are addressed server-side, so the browser only needs
    // self + Spotify Web Playback for the in-app preview player. The dev
    // server's HMR socket is added via `devConnect` above.
    `connect-src 'self' https://api.spotify.com https://accounts.spotify.com${devConnect}`,
    "frame-src 'self' https://accounts.google.com https://accounts.spotify.com",
    "frame-ancestors 'none'",
    "form-action 'self' https://accounts.google.com https://appleid.apple.com",
    "base-uri 'self'",
    "object-src 'none'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "upgrade-insecure-requests",
  ].join("; ");
}

// The Apple Music connect page runs MusicKit, which talks to Apple directly.
// Only that page may.
const APPLE_HOSTS =
  "https://*.apple.com https://*.itunes.apple.com https://*.mzstatic.com";

export function buildAppleConnectCsp(baseCsp: string): string {
  return baseCsp
    .replace("connect-src 'self'", `connect-src 'self' ${APPLE_HOSTS}`)
    .replace("frame-src 'self'", `frame-src 'self' ${APPLE_HOSTS}`);
}
