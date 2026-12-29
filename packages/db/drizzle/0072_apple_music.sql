-- Apple Music: the connection, the playlists made there and the artists
-- hidden from its Discover rail, each the counterpart of a Spotify table.
--
-- spotify_on / apple_music_on are the user's own switches in Preferences.
-- users.spotify_enabled stays the operator's: Spotify needs both.
ALTER TABLE "users" ADD COLUMN "spotify_on" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "apple_music_on" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE TABLE "user_apple_music_tokens" (
	"user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"user_token_enc" text NOT NULL,
	"storefront" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "show_apple_music_playlists" (
	"show_id" uuid NOT NULL REFERENCES "shows"("id") ON DELETE cascade,
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"performer_id" uuid NOT NULL REFERENCES "performers"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"playlist_id" text NOT NULL,
	"track_count" integer NOT NULL,
	"duration_ms" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "show_apple_music_playlists_show_user_kind_performer_idx" ON "show_apple_music_playlists" ("show_id","user_id","kind","performer_id");--> statement-breakpoint
CREATE INDEX "show_apple_music_playlists_performer_idx" ON "show_apple_music_playlists" ("performer_id");--> statement-breakpoint
CREATE INDEX "show_apple_music_playlists_user_idx" ON "show_apple_music_playlists" ("user_id");--> statement-breakpoint
CREATE TABLE "user_apple_music_skipped_artists" (
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"artist_name" text NOT NULL,
	"skipped_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_apple_music_skipped_artists_pkey" PRIMARY KEY("user_id","artist_name")
);
