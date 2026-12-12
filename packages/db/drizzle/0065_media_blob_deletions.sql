-- Queue object-storage deletes for every removed media_assets row.
--
-- Deleting an account or a show drops media_assets rows through FK
-- cascades (0022, and media_assets.show_id ON DELETE CASCADE), but nothing
-- deleted the photo and video objects behind them, and once the rows were
-- gone the orphan-media sweep had no way to find those keys. Account
-- deletion promised the blobs were removed; they were not.
--
-- A row trigger sees cascaded deletes too, so it covers account delete,
-- show delete / deleteAll, the nightly watching-show expiry, Discover's
-- unwatch, media.delete and the orphan sweep alike. The prune/nightly
-- orphan-media phase drains the queue and retries failures.

CREATE TABLE "media_blob_deletions" (
  "key" text PRIMARY KEY NOT NULL,
  "enqueued_at" timestamp DEFAULT now() NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "last_attempt_at" timestamp
);
--> statement-breakpoint

CREATE OR REPLACE FUNCTION enqueue_media_blob_deletions() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.variants IS NULL OR jsonb_typeof(OLD.variants) <> 'object' THEN
    RETURN NULL;
  END IF;

  INSERT INTO media_blob_deletions (key)
  SELECT DISTINCT v.value->>'key'
  FROM jsonb_each(OLD.variants) AS v
  WHERE jsonb_typeof(v.value) = 'object'
    AND coalesce(v.value->>'key', '') <> ''
  ON CONFLICT (key) DO NOTHING;

  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER enqueue_media_blob_deletions
AFTER DELETE ON media_assets
FOR EACH ROW
EXECUTE FUNCTION enqueue_media_blob_deletions();
