ALTER TABLE "venues" ADD COLUMN "address" text;
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "entry_guide" text;
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "guide_checked_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "outdoor_source" text;
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "guide_tried_at" timestamp with time zone;
