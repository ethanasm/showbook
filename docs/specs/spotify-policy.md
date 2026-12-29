# Spotify: what the Developer Policy means for this code

Spotify's Developer Terms and Policy (the version binding on existing apps
from 2027-01-07, read in full on 2026-12-28) decide several design choices
here. Check this page before adding anything that uses Spotify.

| Rule | What the code does |
| --- | --- |
| No lasting store of Spotify Content | Title → track lookups live in process memory for 24 hours (`packages/api/src/spotify-track-resolver.ts`). Never write a Spotify id, URL, image or metadata to a shared table: links to an artist on Spotify are searches by name, and an imported artist's photo comes from Ticketmaster or Wikidata. Migration 0073 cleared what older versions stored; the emptied columns (`performers.spotify_artist_id`, `songs.spotify_track_id`, `songs.duration_ms`, `shows.spotify_prep_track_count`, `shows.spotify_post_track_count`) and the `albums` table are dropped by a follow-up migration, due before 2027-01-07. The release running while 0073 was applied (or a rollback to it) could still write Spotify values, so the follow-up must repeat 0073's `performers.image_url` update as well. |
| Delete a user's personal data within 5 days of a disconnect | Disconnecting in Showbook deletes everything at once (`disconnectSpotify`). A connection removed on Spotify's side is found when a token refresh is refused, and the daily `spotify/purge-revoked-tokens` job deletes it after 2 days. The same job deletes connections whose Spotify switch is off, and leftovers on accounts with no connection. Connecting a different Spotify account deletes the previous one's data first. Database backups keep deleted rows for up to 30 days. Every Spotify-shaped column must be listed in `spotify-disconnect-registry.ts`; a test enforces it. |
| Don't combine Spotify Content with another service's | Song previews come from iTunes for everyone and carry no Spotify data. A second music service gets its own buttons, playlists and tables, and the two never share song data. |
| Request only the scopes in use | `SPOTIFY_SCOPES` in `packages/api/src/spotify.ts`. A scope with no shipped feature behind it has to go. |
| No Spotify Content into AI models | Nothing from Spotify may reach `packages/api/src/groq.ts` or the MCP tools in `packages/mcp`. |
| No analysis of Spotify Content to build user or listening metrics | No library ring, play counts, top-track matches or album-based predictions from Spotify. The Spotify rail of songs heard live lists the ones not yet saved and shows no counts. The year-end playlist is picked from Showbook's own setlist data. |
| End-user terms must cover Spotify | The Spotify sections of `apps/web/app/(public)/terms` and `/privacy`. |

Until Spotify approves the app for its Business tier, development mode allows
five users, enforced by `users.spotify_enabled` (`docs/GUARDRAILS.md`
§ "Gmail and Spotify access").
