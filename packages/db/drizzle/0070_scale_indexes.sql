-- Indexes and one trigger rewrite for deletes and orphan checks.
--
-- Every column below is a foreign key (or a lookup key of the orphan-cleanup
-- triggers) that had no index leading with it, so Postgres scanned the whole
-- child table once per deleted parent row, and the per-row cleanup triggers
-- scanned it again. None of it shows with a handful of users. Seeded with
-- 1,000 users (100k announcements, 300k show_performers, 2.3M song
-- appearances), deleting one account took about 5 s and each deleted corpus
-- setlist about 150 ms.

CREATE INDEX IF NOT EXISTS "show_performers_performer_idx"
  ON "show_performers" ("performer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_performer_follows_performer_idx"
  ON "user_performer_follows" ("performer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_venue_follows_venue_idx"
  ON "user_venue_follows" ("venue_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "show_announcement_links_announcement_idx"
  ON "show_announcement_links" ("announcement_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_digest_entries_announcement_idx"
  ON "user_digest_entries" ("announcement_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_venue_names_venue_idx"
  ON "user_venue_names" ("venue_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "enrichment_queue_performer_idx"
  ON "enrichment_queue" ("performer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "show_spotify_playlists_performer_idx"
  ON "show_spotify_playlists" ("performer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "show_spotify_playlists_user_idx"
  ON "show_spotify_playlists" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appearances_tour_setlist_idx"
  ON "setlist_song_appearances" ("tour_setlist_id")
  WHERE "tour_setlist_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prediction_eval_shows_tour_setlist_idx"
  ON "prediction_eval_shows" ("tour_setlist_id")
  WHERE "tour_setlist_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prediction_snapshots_user_idx"
  ON "prediction_snapshots" ("served_to_user_id")
  WHERE "served_to_user_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_imports_show_idx"
  ON "email_imports" ("show_id")
  WHERE "show_id" IS NOT NULL;
--> statement-breakpoint

-- `x = ANY(array_column)` cannot use the GIN index on support_performer_ids;
-- `array_column @> ARRAY[x]` can, and means the same thing. Both functions
-- are otherwise unchanged from migration 0026.
CREATE OR REPLACE FUNCTION cleanup_announcements_after_performer_unfollow() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ann_row record;
BEGIN
  FOR ann_row IN
    SELECT id FROM announcements
    WHERE headliner_performer_id = OLD.performer_id
       OR support_performer_ids @> ARRAY[OLD.performer_id]
  LOOP
    IF NOT announcement_has_preserver(ann_row.id) THEN
      DELETE FROM announcements WHERE id = ann_row.id;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION cleanup_orphaned_performer() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  candidate uuid;
  candidates uuid[];
BEGIN
  IF TG_TABLE_NAME = 'show_performers' THEN
    candidates := ARRAY[OLD.performer_id];
  ELSIF TG_TABLE_NAME = 'user_performer_follows' THEN
    candidates := ARRAY[OLD.performer_id];
  ELSIF TG_TABLE_NAME = 'announcements' THEN
    -- Headliner + every support performer needs a chance to be cleaned
    -- up; the announcement was the last reference for any of them.
    candidates := ARRAY[OLD.headliner_performer_id];
    IF OLD.support_performer_ids IS NOT NULL THEN
      candidates := candidates || OLD.support_performer_ids;
    END IF;
  ELSIF TG_TABLE_NAME = 'media_asset_performers' THEN
    candidates := ARRAY[OLD.performer_id];
  END IF;

  IF candidates IS NULL THEN
    RETURN NULL;
  END IF;

  FOREACH candidate IN ARRAY candidates LOOP
    IF candidate IS NULL THEN CONTINUE; END IF;
    IF NOT EXISTS (SELECT 1 FROM show_performers WHERE performer_id = candidate)
       AND NOT EXISTS (SELECT 1 FROM user_performer_follows WHERE performer_id = candidate)
       AND NOT EXISTS (SELECT 1 FROM announcements WHERE headliner_performer_id = candidate)
       AND NOT EXISTS (SELECT 1 FROM announcements WHERE support_performer_ids @> ARRAY[candidate])
       AND NOT EXISTS (SELECT 1 FROM media_asset_performers WHERE performer_id = candidate) THEN
      DELETE FROM performers WHERE id = candidate;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
