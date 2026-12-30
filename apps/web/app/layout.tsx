import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { Figtree } from "next/font/google";
import { SessionProvider } from "next-auth/react";
import { Toaster } from "sonner";
import { TRPCProvider } from "@/lib/trpc";
import { NavigationProgress } from "@/components/NavigationProgress";
import { BootFallback } from "@/components/BootFallback";
import { BOOT_FALLBACK_SCRIPT } from "@/lib/boot-fallback";
import { TIME_ZONE_SCRIPT } from "@/lib/time-zone-script";
import "./globals.css";

// Type system: Figtree, weights 400 to 800 (Datebook design system), exposed
// as `--font-sans`. Figures keep their alignment through tabular numerals
// (`font-feature-settings: "tnum"`) rather than a monospace face.
const sansFont = Figtree({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap",
});

const SITE_DESCRIPTION =
  "Personal tracker for concerts, theatre, comedy & festivals — with setlist predictions, Gmail ticket import, and Apple Music playlists.";

export const metadata: Metadata = {
  // Link unfurlers need absolute image URLs. Every public page renders per
  // request, so this reads the running server's origin, not the build's.
  metadataBase: new URL(process.env.NEXTAUTH_URL || "http://localhost:3001"),
  title: "Showbook",
  description: SITE_DESCRIPTION,
  // Discord / Slack / iMessage / X previews. They ignore SVG, so this is a
  // PNG rendered from /public/og.svg; re-render it when the SVG changes.
  openGraph: {
    title: "Showbook",
    description: SITE_DESCRIPTION,
    type: "website",
    siteName: "Showbook",
    images: [
      {
        url: "/og.png",
        width: 1200,
        height: 630,
        alt: "Showbook — track every show you've seen and every show you're going to.",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Showbook",
    description: SITE_DESCRIPTION,
    images: ["/og.png"],
  },
};

// Lock the viewport explicitly. iOS Safari renders pages at ~980 CSS-px
// when the viewport meta is missing or ambiguous, which trips every
// `max-width: 899px` breakpoint into desktop mode on a phone. Next.js
// supplies a default, but we declare ours so behavior never depends on
// the framework's defaults.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={sansFont.variable}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT_FALLBACK_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: TIME_ZONE_SCRIPT }} />
      </head>
      <body style={{ fontFamily: "var(--font-sans), sans-serif" }}>
        <BootFallback />
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        <SessionProvider>
          <TRPCProvider>
            {children}
          </TRPCProvider>
        </SessionProvider>
        <Toaster
          position="bottom-right"
          theme="dark"
          richColors={false}
          closeButton
          toastOptions={{
            style: {
              background: "var(--surface)",
              color: "var(--ink)",
              border: "1px solid var(--rule-strong)",
              borderRadius: 0,
              fontFamily: "var(--font-sans), sans-serif",
              fontSize: 13,
              letterSpacing: -0.1,
            },
          }}
        />
      </body>
    </html>
  );
}
