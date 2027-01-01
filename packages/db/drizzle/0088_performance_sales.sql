ALTER TABLE "performances" ADD COLUMN "source_status" text;--> statement-breakpoint
ALTER TABLE "performances" ADD COLUMN "ticket_url" text;--> statement-breakpoint
CREATE TABLE "performance_sales" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "performance_id" uuid NOT NULL REFERENCES "performances"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "name" text,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "url" text,
  "revision" integer DEFAULT 1 NOT NULL,
  "first_seen_at" timestamp with time zone NOT NULL,
  "last_seen_at" timestamp with time zone NOT NULL,
  "missing_since" timestamp with time zone,
  CONSTRAINT "performance_sales_kind_check" CHECK ("kind" IN ('public', 'presale'))
);--> statement-breakpoint
CREATE INDEX "performance_sales_performance_idx" ON "performance_sales" ("performance_id");--> statement-breakpoint
CREATE UNIQUE INDEX "performance_sales_public_uq" ON "performance_sales" ("performance_id") WHERE "kind" = 'public';--> statement-breakpoint
CREATE INDEX "performance_sales_starts_idx" ON "performance_sales" ("starts_at");
