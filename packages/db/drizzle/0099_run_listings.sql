ALTER TABLE "listed_productions" ADD COLUMN "run_start" date;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "run_end" date;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "room" text;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "room_address" text;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "support" text[];--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "sale_state" text;--> statement-breakpoint
ALTER TABLE "listed_productions" ADD COLUMN "missing_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shows" ADD COLUMN "listed_production_id" uuid REFERENCES "listed_productions"("id") ON DELETE SET NULL;
