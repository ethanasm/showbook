-- Song previews come from Apple's iTunes Search API only.
--
-- `spotify_preview_url` held whichever URL the old resolver found: Spotify's
-- or, when Spotify had none, Apple's. Spotify's Developer Terms bar a lasting
-- store of its content and mixing it with another service's, so the lookup no
-- longer involves Spotify, and every song is looked up again on its next tap.
--
-- `preview_url` and `preview_checked_at` replace `spotify_preview_url` and
-- `preview_resolved_at`. The old pair stays for now: the previous release
-- still reads and writes it between this migration and the container swap,
-- which is also why the new code must not read it. A later migration drops
-- both.
ALTER TABLE "songs" ADD COLUMN "preview_url" text;--> statement-breakpoint
ALTER TABLE "songs" ADD COLUMN "preview_checked_at" timestamp;--> statement-breakpoint
UPDATE "songs" SET "spotify_preview_url" = NULL, "preview_resolved_at" = NULL
WHERE "spotify_preview_url" IS NOT NULL OR "preview_resolved_at" IS NOT NULL;
