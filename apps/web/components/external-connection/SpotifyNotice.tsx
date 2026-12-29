import { SPOTIFY_NOTICE } from "@showbook/shared";

/** The Spotify privacy and terms wording, closed until it is opened. */
export function SpotifyNotice() {
  return (
    <details
      data-testid="spotify-notice"
      style={{ fontSize: 12.5, lineHeight: 1.5, color: "var(--ink)", paddingTop: 8 }}
    >
      <summary style={{ cursor: "pointer", minHeight: 24 }}>{SPOTIFY_NOTICE.title}</summary>
      <p>{SPOTIFY_NOTICE.intro}</p>
      <p>
        <a href="/privacy" target="_blank" rel="noopener">Privacy policy</a>
        {" · "}
        <a href="/terms" target="_blank" rel="noopener">Terms</a>
      </p>
      <NoticeList title="Privacy" items={SPOTIFY_NOTICE.privacy} />
      <NoticeList title="Terms" items={SPOTIFY_NOTICE.terms} />
    </details>
  );
}

function NoticeList({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <>
      <h3 style={{ fontSize: "inherit", fontWeight: 600, margin: "8px 0 4px" }}>{title}</h3>
      <ul style={{ paddingLeft: 18, margin: 0, listStyle: "disc" }}>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </>
  );
}
