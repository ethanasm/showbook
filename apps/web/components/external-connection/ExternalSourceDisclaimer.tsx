"use client";

import { Database, Sparkles, Shield } from "lucide-react";
import { SpotifyNotice } from "./SpotifyNotice";

export type ExternalSource = "spotify" | "appleMusic" | "setlistfm" | "gmail";

interface SourceCopy {
  store: string;
  use: string;
  revoke: string;
}

const COPY: Record<ExternalSource, SourceCopy> = {
  spotify: {
    store:
      "Your Spotify ID, display name, plan and encrypted access tokens, links to playlists we made, artists you've dismissed, and counts of plays around your shows.",
    use: "Builds Hype and Heard playlists, identifies songs, and surfaces show stats. We never post on your behalf.",
    revoke:
      "Disconnect anytime in Preferences and we delete it at once.",
  },
  appleMusic: {
    store:
      "An encrypted Apple Music access token, your account's country, links to playlists we made, and artists you've dismissed.",
    use: "Builds Hype and Heard playlists, adds songs you pick to your library, and checks which artists and songs you already have.",
    revoke:
      "Disconnect anytime in Preferences and we delete it at once.",
  },
  setlistfm: {
    store:
      "Your setlist.fm username (no password, no token — it's the only credential setlist.fm uses).",
    use: "Pulls every concert you've marked attended on setlist.fm, including the setlist itself.",
    revoke: "Change or clear it anytime in Preferences.",
  },
  gmail: {
    store:
      "Nothing from your inbox. We read tickets in real time and only persist the shows you tick to import.",
    use: "Finds ticket confirmations from Ticketmaster, AXS, See Tickets, and Eventbrite to pre-fill your logbook.",
    revoke: "Read-only access. Revoke anytime from your Google account.",
  },
};

export function ExternalSourceDisclaimer({
  source,
}: {
  source: ExternalSource;
}) {
  const copy = COPY[source];
  return (
    <div style={containerStyle} data-testid={`disclaimer-${source}`}>
      <div style={eyebrowStyle}>What we store</div>
      <Row icon={<Database size={12} aria-hidden />}>{copy.store}</Row>
      <Row icon={<Sparkles size={12} aria-hidden />}>{copy.use}</Row>
      <Row icon={<Shield size={12} aria-hidden />}>{copy.revoke}</Row>
      {source === "spotify" && <SpotifyNotice />}
    </div>
  );
}

function Row({
  icon,
  children,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div style={rowStyle}>
      <span style={iconCellStyle}>{icon}</span>
      <span style={textStyle}>{children}</span>
    </div>
  );
}

const containerStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  paddingTop: 12,
  paddingBottom: 4,
  marginTop: 4,
  borderTop: "1px solid var(--rule)",
};

const eyebrowStyle: React.CSSProperties = {
  fontFamily: "var(--font-sans), sans-serif",
  fontSize: 11.5,
  color: "var(--muted)",
  marginBottom: 2,
};

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
};

const iconCellStyle: React.CSSProperties = {
  flex: "0 0 16px",
  marginTop: 3,
  color: "var(--muted)",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
};

const textStyle: React.CSSProperties = {
  fontFamily: "var(--font-sans), sans-serif",
  fontSize: 12.5,
  lineHeight: 1.5,
  color: "var(--ink)",
};
