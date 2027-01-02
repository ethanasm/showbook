ALTER TABLE "listed_productions" ADD COLUMN "run_start" date;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "run_end" date;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "room" text;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "room_address" text;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "support" text[];--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "sale_state" text;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "missing_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shows" ADD COLUMN "listed_production_id" uuid REFERENCES "listed_productions"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "shown_venue_id" uuid REFERENCES "venues"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "shown_run_end" date;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "shown_performer_ids" uuid[];--> statement-breakpoint
ALTER TABLE "listed_performances" ADD COLUMN "shown_at" timestamp with time zone;
