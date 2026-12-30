/**
 * What we say about Google's "hasn't verified this app" screen, before
 * anyone reaches it. Google shows it to every account that connects Gmail
 * until Showbook passes its review; delete this and its uses then.
 */
export const GMAIL_WARNING = {
  title: 'Google will show a warning first',
  body: "It says Google hasn't verified this app, because Google hasn't reviewed Showbook yet. To go on, choose Advanced, then the link to Showbook. Access is read-only: Showbook can't send, change or delete your email.",
  /** One line, for a spot with no room for the rest. */
  short: "With Gmail, Google warns that it hasn't verified Showbook yet. Access is read-only.",
} as const;
