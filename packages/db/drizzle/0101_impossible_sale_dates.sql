-- Ticketmaster sends 9999-12-30 for a sale it has no date for. Same rule as
-- `saleTime` in packages/api/src/ticketmaster.ts: a sale opens on the show's
-- day at the latest, and is never years away.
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
