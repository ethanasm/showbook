import type { Metadata } from "next";
import { ConnectAppleMusic } from "./ConnectAppleMusic.client";

export const metadata: Metadata = {
  title: "Connect Apple Music · Showbook",
  robots: { index: false },
  // Apple's window finds its way back to this page by its referrer. Without
  // one it never answers, and nobody can connect. Only our origin is sent, and
  // the ticket sits after the `#`, which a referrer never carries.
  referrer: "strict-origin",
};

/**
 * Where an Apple Music account gets connected, from the web app (a popup) and
 * from the mobile app (the phone's browser, with a ticket after the `#`).
 * Public because that browser has no Showbook session.
 */
export default function ConnectAppleMusicPage() {
  return <ConnectAppleMusic />;
}
