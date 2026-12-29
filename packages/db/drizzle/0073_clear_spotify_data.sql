-- Clear the Spotify data Showbook kept. Spotify's Developer Policy bars a
-- lasting store of its content and listening metrics from 2027-01-07.
--
-- Only values go here. The previous release still selects these columns and
-- the `albums` table between this migration and the container swap; a later
-- migration drops them. The two preview columns have had no reader since 0070.
UPDATE "performers" SET "spotify_artist_id" = NULL
WHERE "spotify_artist_id" IS NOT NULL;--> statement-breakpoint
-- Artist photos that came from Spotify. The photo route and the nightly
-- backfill find another one.
UPDATE "performers" SET "image_url" = NULL
WHERE "image_url" ~* '^https?://([^/]+\.)?(scdn\.co|spotifycdn\.com)/';--> statement-breakpoint
UPDATE "songs" SET "spotify_track_id" = NULL, "duration_ms" = NULL
WHERE "spotify_track_id" IS NOT NULL OR "duration_ms" IS NOT NULL;--> statement-breakpoint
UPDATE "shows" SET "spotify_prep_track_count" = NULL, "spotify_post_track_count" = NULL
WHERE "spotify_prep_track_count" IS NOT NULL OR "spotify_post_track_count" IS NOT NULL;--> statement-breakpoint
DELETE FROM "albums";--> statement-breakpoint
-- Predictions built on a Spotify album name it in their text. A snapshot whose
-- boosted songs had all been played live too keeps only a nudged probability,
-- and no Spotify data.
DELETE FROM "prediction_cache"
WHERE "prediction_json"::text LIKE '%expected from new album%';--> statement-breakpoint
DELETE FROM "prediction_snapshots"
WHERE "prediction_json"::text LIKE '%expected from new album%';--> statement-breakpoint
ALTER TABLE "songs" DROP COLUMN "spotify_preview_url";--> statement-breakpoint
ALTER TABLE "songs" DROP COLUMN "preview_resolved_at";
