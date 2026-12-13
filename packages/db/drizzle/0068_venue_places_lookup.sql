-- Two timestamps that keep Google Places calls per venue to a minimum and
-- stored Places data inside Google's caching terms.
--
-- google_coords_at: when latitude/longitude were last written from a Google
-- Places response. Google allows caching coordinates for 30 consecutive
-- calendar days (place IDs may be kept indefinitely), so the nightly venue
-- job re-fetches coordinates older than that by place ID.
--
-- places_lookup_at: when a Places lookup was last attempted for the venue,
-- hit or miss. Venues are shared rows, so one lookup serves every user; a
-- venue Google cannot resolve used to be re-queried on every follow and
-- every show save.
--
-- Backfill: the source of existing coordinates was never recorded. Rows with
-- a place ID are treated as Google-sourced, with a start date spread at
-- random over the past 20 days. The spread is deliberate: the nightly job
-- refreshes a fixed number of venues per run, and one shared start date
-- would make every venue come due on the same night. Rows with a place ID
-- count as already looked up.

ALTER TABLE "venues"
  ADD COLUMN IF NOT EXISTS "google_coords_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "venues"
  ADD COLUMN IF NOT EXISTS "places_lookup_at" timestamptz;
--> statement-breakpoint
UPDATE "venues"
SET "google_coords_at" = now() - (random() * interval '20 days')
WHERE "google_place_id" IS NOT NULL
  AND "latitude" IS NOT NULL
  AND "google_coords_at" IS NULL;
--> statement-breakpoint
UPDATE "venues"
SET "places_lookup_at" = now()
WHERE "google_place_id" IS NOT NULL
  AND "places_lookup_at" IS NULL;
