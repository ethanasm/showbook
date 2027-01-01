-- Two artists carried someone else's details, because lookups by name used to
-- take the first result whoever it was. The row for Syd was given Wilco's
-- MusicBrainz id, so a Wilco listing renamed it and it kept Syd's photo and
-- ids. Jeff Arcuri has Shane Gillis's Spotify id. Cleared, so that the nightly
-- lookups and the photo route fill in the right ones.
UPDATE "performers"
SET "ticketmaster_attraction_id" = NULL, "spotify_artist_id" = NULL, "image_url" = NULL
WHERE "musicbrainz_id" = '9e53f84d-ef44-4c16-9677-5fd4d78cbd7d'
  AND "ticketmaster_attraction_id" = 'K8vZ9178nYV';--> statement-breakpoint
UPDATE "performers"
SET "spotify_artist_id" = NULL
WHERE lower("name") = 'jeff arcuri' AND "spotify_artist_id" = '4Voj5mMTNvEhyP1hmPJAeM';
