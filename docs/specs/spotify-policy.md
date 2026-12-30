# Spotify: what the Developer Policy means for this code

Spotify's Developer Terms and Policy (the version binding on existing apps
from 2027-01-07, read in full on 2026-12-28) decide several design choices
here. Check this page before adding anything that uses Spotify.

| Rule | What the code does |
| --- | --- |
| No lasting store of Spotify Content | Title → track lookups live in process memory for 24 hours (`packages/api/src/spotify-track-resolver.ts`). Never write a Spotify id, URL or metadata to a shared table. Open, due before 2027-01-07: nightly jobs still write `performers.spotify_artist_id` and the `albums` table, and old `songs.spotify_track_id` values, plus `duration_ms` values the old preview lookup copied from Spotify, are still stored. |
| Delete a user's personal data within 5 days of a disconnect | Disconnecting in Showbook deletes everything at once (`disconnectSpotify`). A connection removed on Spotify's side is found when a token refresh is refused, and the daily `spotify/purge-revoked-tokens` job deletes it after 2 days. The same job deletes connections whose Spotify switch is off, and leftovers on accounts with no connection. Connecting a different Spotify account deletes the previous one's data first. Database backups keep deleted rows for up to 30 days. Every Spotify-shaped column must be listed in `spotify-disconnect-registry.ts`; a test enforces it. |
| Don't combine Spotify Content with another service's | Song previews come from iTunes for everyone and carry no Spotify data. A second music service gets its own buttons, playlists and tables, and the two never share song data. "Open in Spotify" beside a playing preview is a plain search link made from the title and artist, not a looked-up track. |
| Request only the scopes in use | `SPOTIFY_SCOPES` in `packages/api/src/spotify.ts`. A scope with no shipped feature behind it has to go. |
| No Spotify Content into AI models | Nothing from Spotify may reach `packages/api/src/groq.ts` or the MCP tools in `packages/mcp`. |
| No analysis of Spotify Content to build user or listening metrics | Open: the library ring, play counts around shows, the top-50 match and the nightly album sweep predate the rule. |
| End-user terms must cover Spotify | `SPOTIFY_NOTICE` in `packages/shared`, shown where an account connects Spotify and in its settings, on web and mobile. The public terms and privacy pages don't name Spotify: only the accounts the operator picks can use it, and nobody else is shown the word (`apps/web/tests/spotify-hidden.spec.ts`). Put it back on the public pages before opening Spotify to everyone. |

Until Spotify approves the app for its Business tier, development mode allows
five users, enforced by `users.spotify_enabled` (`docs/GUARDRAILS.md`
§ "Gmail and Spotify access").
