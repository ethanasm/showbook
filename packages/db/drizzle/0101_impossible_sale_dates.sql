-- Ticketmaster sends 9999-12-30 for a sale it has no date for. As in
-- `saleTime` (packages/api/src/ticketmaster.ts), a sale opens on the show's day
-- at the latest. An announcement doesn't say that its show is postponed; a
-- real sale time lost that way comes back with the next ingest.
UPDATE "announcements" SET "on_sale_date" = NULL
WHERE "on_sale_date" > COALESCE("run_end_date", "show_date") + interval '36 hours';
--> statement-breakpoint
UPDATE "performance_sales" SET "starts_at" = NULL
FROM "performances"
WHERE "performances"."id" = "performance_sales"."performance_id"
  AND ("performance_sales"."starts_at" > now() + interval '3 years'
    OR ("performances"."status" <> 'postponed'
      AND "performance_sales"."starts_at" AT TIME ZONE 'UTC' > "performances"."local_date" + interval '36 hours'));
--> statement-breakpoint
UPDATE "performance_sales" SET "ends_at" = NULL WHERE "ends_at" > now() + interval '3 years';
--> statement-breakpoint
UPDATE "performance_sales" SET "moved_from" = NULL WHERE "moved_from" > now() + interval '3 years';
