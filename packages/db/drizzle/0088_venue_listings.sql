CREATE TABLE "listed_productions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "source" text NOT NULL,
  "url" text NOT NULL,
  "title" text NOT NULL,
  "first_seen_at" timestamp with time zone NOT NULL,
  "last_seen_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "listed_productions_url_uq" ON "listed_productions" ("source", "url");--> statement-breakpoint
CREATE TABLE "listed_performances" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "production_id" uuid NOT NULL REFERENCES "listed_productions"("id") ON DELETE CASCADE,
  "source_id" text NOT NULL,
  "local_date" date NOT NULL,
  "local_time" time,
  "time_zone" text NOT NULL,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "status" text NOT NULL,
  "room" text,
  "ticket_url" text,
  "sale_starts_at" timestamp with time zone,
  "tickets_seen_at" timestamp with time zone,
  "not_on_sale_at" timestamp with time zone,
  "first_seen_at" timestamp with time zone NOT NULL,
  "last_seen_at" timestamp with time zone NOT NULL,
  "missing_since" timestamp with time zone,
  CONSTRAINT "listed_performances_status_check" CHECK ("status" IN ('scheduled', 'postponed', 'cancelled'))
);--> statement-breakpoint
CREATE UNIQUE INDEX "listed_performances_source_uq" ON "listed_performances" ("production_id", "source_id");--> statement-breakpoint
CREATE INDEX "listed_performances_starts_idx" ON "listed_performances" ("starts_at");--> statement-breakpoint
CREATE TABLE "listing_reads" (
  "source" text PRIMARY KEY NOT NULL,
  "last_read_at" timestamp with time zone NOT NULL
);
