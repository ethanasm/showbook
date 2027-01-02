CREATE TABLE "venue_listing_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"venue_id" uuid REFERENCES "venues"("id") ON DELETE set null,
	"venue_name" text NOT NULL,
	"url" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "venue_listing_suggestions_uq" ON "venue_listing_suggestions" ("user_id","venue_id");--> statement-breakpoint
CREATE INDEX "venue_listing_suggestions_venue_idx" ON "venue_listing_suggestions" ("venue_id");--> statement-breakpoint
ALTER TABLE "listing_reads" ADD COLUMN "venue_id" uuid REFERENCES "venues"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "listing_reads" ADD COLUMN "official_url" text;--> statement-breakpoint
ALTER TABLE "listing_reads" ADD COLUMN "level" text DEFAULT 'performances' NOT NULL;--> statement-breakpoint
CREATE INDEX "listing_reads_venue_idx" ON "listing_reads" ("venue_id");
