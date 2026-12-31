import path from "node:path";
import type { NextConfig } from "next";

// Baseline security headers applied to every response.
//
// CSP scope (2026-05-17): we tighten every directive except `script-src`
// and `style-src`. Next.js 15 still emits inline framework scripts (RSC
// payloads, route prefetches) and runtime styles (`<style>` tags from
// CSS modules and dnd-kit) that would require a per-request nonce or a
// strict-dynamic hash chain to lock down. That migration is its own PR
// — it needs middleware-side nonce generation, a `headers()`-bridged
// nonce in the root layout, a report-only rollout, and an
// `/api/csp-report` collector. Until then, the directives below still
// block third-party script injection, lock down where the page can
// exfiltrate to, and forbid framing / form retargeting.
const isDev = process.env.NODE_ENV !== "production";

// Next.js dev server uses a WebSocket for HMR; the prod build doesn't,
// so we only widen `connect-src` to include ws/wss in dev.
const devConnect = isDev ? " ws: wss:" : "";

const cspDirectives = [
  "default-src 'self'",
  // Inline scripts remain permitted; Next 15's RSC + prefetch streams
  // require it. `https:` covers next/script `strategy="beforeInteractive"`
  // and the LangFuse / Spotify analytics shims if/when they ship.
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https:",
  // Leaflet, dnd-kit, and Next.js itself inject inline styles. Tightening
  // requires the same nonce work as script-src.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  // Audio sources: Spotify previews (`p.scdn.co`), Apple Music artwork
  // CDN (`mzstatic.com`), and Apple's iTunes preview origin
  // (`audio-ssl.itunes.apple.com`) — the latter is the fallback URL
  // returned by `searchTrackPreview` for the ~all tracks Spotify
  // stopped serving previews for in Nov 2024. Without this entry the
  // browser silently rejects the `<audio>` load with a CSP violation
  // and the row flips to "no preview available".
  "media-src 'self' data: https://*.scdn.co https://*.mzstatic.com https://*.itunes.apple.com",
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

// The Apple Music connect page runs MusicKit, which talks to Apple directly.
// Only that page may.
const APPLE_HOSTS = "https://*.apple.com https://*.itunes.apple.com https://*.mzstatic.com";
const appleConnectCsp = cspDirectives
  .replace("connect-src 'self'", `connect-src 'self' ${APPLE_HOSTS}`)
  .replace("frame-src 'self'", `frame-src 'self' ${APPLE_HOSTS}`);

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: cspDirectives },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
];

const nextConfig: NextConfig = {
  // The prod image ships `.next/standalone`: server.js plus only the
  // node_modules files the server actually imports (~85 MB instead of the
  // full ~1.2 GB workspace install, which drags in Expo / React Native via
  // drizzle-orm's expo-sqlite peer). Tracing starts at the repo root so the
  // workspace packages under packages/* are followed.
  output: "standalone",
  // Stops `next dev` from writing an AGENTS.md here; CLAUDE.md has its advice.
  agentRules: false,
  // Set only by CI, whose Build + Lint + Typecheck job runs `tsc` on the same
  // commit right after its build.
  typescript: { ignoreBuildErrors: process.env.NEXT_SKIP_TYPECHECK === "1" },
  outputFileTracingRoot: path.join(__dirname, "../.."),
  // Files a dependency opens by path at runtime, which import tracing can't
  // see. mcp-budget-governor reads sql/mcpbg.sql before the first counter
  // touch; without it the spend meter refuses every paid call.
  // scripts/check-standalone.mjs (part of `build`) fails if one goes missing.
  outputFileTracingIncludes: {
    "/*": ["../../node_modules/.pnpm/mcp-budget-governor@*/node_modules/mcp-budget-governor/{sql,lua}/*"],
  },
  async headers() {
    // A later match overrides an earlier one, header by header.
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/connect/apple-music",
        headers: [{ key: "Content-Security-Policy", value: appleConnectCsp }],
      },
    ];
  },
  // Upcoming and Logbook merged into one Shows screen (2026-12). The old
  // URLs stay alive for bookmarks, emails and the Get Started links; the
  // incoming query string (`?import=`, `?gmail=`) is carried across.
  async redirects() {
    return [
      { source: "/upcoming", destination: "/shows?view=upcoming", permanent: true },
      { source: "/logbook", destination: "/shows?view=past", permanent: true },
      // Sign-in moved to the home page (2026-12). `?error=` and
      // `?callbackUrl=` are carried across. Not permanent, because browsers
      // would remember that and skip a sign-in page if one ever came back.
      { source: "/signin", destination: "/", permanent: false },
    ];
  },
  experimental: {
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
  },
  images: {
    // `/_next/image` is open to anyone, and its cache otherwise grows to half
    // of the free disk, which on this host is Postgres's disk too.
    maximumDiskCacheSize: 512 * 1024 * 1024,
    remotePatterns: [
      { protocol: "https", hostname: "s1.ticketm.net" },
      // Spotify artist images (saved to performers.imageUrl on Spotify import).
      { protocol: "https", hostname: "i.scdn.co" },
      { protocol: "https", hostname: "mosaic.scdn.co" },
      // Apple Music artwork.
      { protocol: "https", hostname: "**.mzstatic.com" },
      // Wikimedia Commons headshots for theatre cast (Wikidata P18). The
      // Special:Redirect/file URL on commons.wikimedia.org redirects to the
      // thumb.wikimedia.org (resized) or upload.wikimedia.org (original) CDN.
      // next/image only matches the first URL against these patterns; the
      // CDN hosts are listed so a CDN URL can also be passed directly.
      { protocol: "https", hostname: "commons.wikimedia.org" },
      { protocol: "https", hostname: "thumb.wikimedia.org" },
      { protocol: "https", hostname: "upload.wikimedia.org" },
    ],
  },
  transpilePackages: [
    "@showbook/db",
    "@showbook/api",
    "@showbook/shared",
    "@showbook/jobs",
    "@showbook/scrapers",
    "@showbook/mcp",
    "@showbook/emails",
    "@showbook/observability",
  ],
  serverExternalPackages: [
    "sharp",
    "pg-boss",
    "pino",
    "pino-pretty",
    "thread-stream",
    "@axiomhq/pino",
    // unpdf is a Node-only PDF parser used inside dynamic imports in
    // server routes; bundling it triggers `import.meta` and worker
    // resolution warnings, so we externalize it and load from
    // node_modules at runtime.
    "unpdf",
  ],
  // Next 16 defaults to Turbopack; the previous `webpack(config, { isServer })`
  // hook was a stale duplicate of `serverExternalPackages` above, so dropping
  // it lets the Turbopack build proceed.
};

export default nextConfig;
