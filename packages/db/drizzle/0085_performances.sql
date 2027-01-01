ALTER TABLE "venues" ADD COLUMN "time_zone" text;--> statement-breakpoint
CREATE TABLE "performances" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "announcement_id" uuid REFERENCES "announcements"("id") ON DELETE SET NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE CASCADE,
  "local_date" date NOT NULL,
  "local_time" time,
  "time_zone" text,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "status" text DEFAULT 'scheduled' NOT NULL,
  "source" text NOT NULL,
  "source_id" text NOT NULL,
  "revision" integer DEFAULT 1 NOT NULL,
  "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "performances_status_check" CHECK ("status" IN ('scheduled', 'postponed', 'cancelled')),
  CONSTRAINT "performances_start_check" CHECK ("starts_at" IS NULL OR "local_time" IS NOT NULL)
);--> statement-breakpoint
CREATE UNIQUE INDEX "performances_source_uq" ON "performances" ("source", "source_id");--> statement-breakpoint
CREATE INDEX "performances_announcement_idx" ON "performances" ("announcement_id");--> statement-breakpoint
CREATE INDEX "performances_venue_date_idx" ON "performances" ("venue_id", "local_date");--> statement-breakpoint
ALTER TABLE "shows" ADD COLUMN "performance_id" uuid;--> statement-breakpoint
ALTER TABLE "shows" ADD CONSTRAINT "shows_performance_id_fk" FOREIGN KEY ("performance_id") REFERENCES "performances"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX "shows_performance_idx" ON "shows" ("performance_id") WHERE "performance_id" IS NOT NULL;
