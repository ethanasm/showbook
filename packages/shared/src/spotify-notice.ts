/**
 * The privacy and terms wording for Spotify. The public privacy and terms
 * pages don't name Spotify, because only the accounts the operator picks can
 * use it. Those accounts read this where they connect Spotify and in its
 * settings, on web and mobile. Spotify's Developer Terms require the terms
 * part of every app, so don't trim it (docs/specs/spotify-policy.md).
 */
export const SPOTIFY_NOTICE = {
  title: 'Privacy and terms for Spotify',
  intro:
    "Connecting Spotify means you accept these. They add to Showbook's privacy policy and terms.",
  privacy: [
    'We read the artists you follow (when you import them), whether songs from your shows are in your library, and your recent and most-played tracks. We create playlists and save songs when you ask.',
    'We store your Spotify ID, display name, plan and encrypted tokens, links to playlists we made, artists you hid from suggestions, and counts of plays around your shows.',
    "We don't sell it, use it for ads or send it to AI services.",
    'Disconnect in Preferences and we delete it at once. If you remove Showbook in your Spotify account settings instead, we delete it within five days. Our database backups keep deleted data for up to 30 days before they expire.',
    'Playlists we made stay in your Spotify account until you delete them there.',
  ],
  terms: [
    "Your use of Spotify stays under your own agreement with Spotify. Showbook is a separate product: Spotify doesn't make, endorse or sponsor it.",
    "Showbook alone is responsible for Showbook. Spotify makes no warranties about it, and we disclaim on Spotify's behalf all implied warranties, including merchantability, fitness for a particular purpose and non-infringement. Spotify has no liability to you for your use of Showbook.",
    "Don't modify or make derivative works from the Spotify platform, service or content, and don't decompile, reverse-engineer or disassemble them, except where the law gives you that right despite this limit.",
    'Spotify is a third-party beneficiary of these terms and the privacy policy, and can enforce them directly.',
  ],
} as const;
