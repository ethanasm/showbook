-- Song previews come from Apple's iTunes Search API only.
--
-- `spotify_preview_url` held whichever URL the old resolver found: Spotify's
-- or, when Spotify had none, Apple's. Spotify's Developer Terms bar a lasting
-- store of its content and mixing it with another service's, so the lookup no
-- longer involves Spotify. Clearing the timestamp makes the next tap on each
-- song ask iTunes again.
--
-- The old column is emptied, not dropped: the previous release still reads it
-- between this migration and the container swap. A later migration drops it.
ALTER TABLE "songs" ADD COLUMN "preview_url" text;--> statement-breakpoint
UPDATE "songs" SET "spotify_preview_url" = NULL, "preview_resolved_at" = NULL
WHERE "spotify_preview_url" IS NOT NULL OR "preview_resolved_at" IS NOT NULL;
