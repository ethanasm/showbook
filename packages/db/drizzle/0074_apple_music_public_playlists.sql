-- The user's choice to make new Apple Music playlists public, off by default,
-- and the link Apple gives a public one.
ALTER TABLE "users" ADD COLUMN "apple_music_playlists_public" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "show_apple_music_playlists" ADD COLUMN "public_url" text;
