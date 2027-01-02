-- As `endOfDay` in packages/api/src/ticketmaster.ts: a sale opens before the
-- show's day is over on the venue's clock. 0101 allowed 36 hours, which is into
-- the next morning in most of the world. Without a zone it still does.
WITH "known" AS MATERIALIZED (SELECT "name" FROM pg_timezone_names),
"listed" AS MATERIALIZED (
  SELECT "announcements"."id",
    COALESCE("announcements"."run_end_date", "announcements"."show_date") AS "last_day",
    COALESCE(
      (SELECT min("time_zone") FROM "performances" WHERE "announcement_id" = "announcements"."id" HAVING count(DISTINCT "time_zone") = 1),
      "venues"."time_zone"
    ) AS "zone"
  FROM "announcements"
  JOIN "venues" ON "venues"."id" = "announcements"."venue_id"
  WHERE "announcements"."on_sale_date" >= COALESCE("announcements"."run_end_date", "announcements"."show_date")
    AND NOT EXISTS (SELECT 1 FROM "performances" WHERE "announcement_id" = "announcements"."id" AND "status" = 'postponed')
)
UPDATE "announcements" SET "on_sale_date" = NULL
FROM "listed" JOIN "known" ON "known"."name" = "listed"."zone"
WHERE "announcements"."id" = "listed"."id"
  AND "announcements"."on_sale_date" AT TIME ZONE 'UTC' >= ("listed"."last_day" + 1)::timestamp AT TIME ZONE "known"."name";
--> statement-breakpoint
WITH "known" AS MATERIALIZED (SELECT "name" FROM pg_timezone_names),
"listed" AS MATERIALIZED (
  SELECT "performances"."id", "performances"."local_date", COALESCE("performances"."time_zone", "venues"."time_zone") AS "zone"
  FROM "performances"
  JOIN "venues" ON "venues"."id" = "performances"."venue_id"
  WHERE "performances"."status" <> 'postponed'
)
UPDATE "performance_sales" SET "starts_at" = NULL
FROM "listed" JOIN "known" ON "known"."name" = "listed"."zone"
WHERE "performance_sales"."performance_id" = "listed"."id"
  AND "performance_sales"."starts_at" >= ("listed"."local_date" + 1)::timestamp AT TIME ZONE "known"."name";
