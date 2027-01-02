CREATE TABLE "show_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"reasons" text[] NOT NULL,
	"subject" text NOT NULL,
	"title" text NOT NULL,
	"venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
	"announcement_id" uuid REFERENCES "announcements"("id") ON DELETE set null,
	"performance_id" uuid REFERENCES "performances"("id") ON DELETE set null,
	"performer_ids" uuid[] NOT NULL,
	"dates" date[] NOT NULL,
	"first_date" date NOT NULL,
	"last_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "show_notices_once_uq" ON "show_notices" ("user_id","subject","first_date","performer_ids");--> statement-breakpoint
CREATE INDEX "show_notices_user_idx" ON "show_notices" ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "show_notices_venue_idx" ON "show_notices" ("venue_id");--> statement-breakpoint
CREATE INDEX "show_notices_announcement_idx" ON "show_notices" ("announcement_id");--> statement-breakpoint
CREATE INDEX "show_notices_performance_idx" ON "show_notices" ("performance_id");--> statement-breakpoint
CREATE TABLE "announcement_supports" (
	"announcement_id" uuid NOT NULL REFERENCES "announcements"("id") ON DELETE cascade,
	"performer_id" uuid NOT NULL REFERENCES "performers"("id") ON DELETE cascade,
	"first_seen_at" timestamp with time zone,
	CONSTRAINT "announcement_supports_pkey" PRIMARY KEY ("announcement_id","performer_id")
);--> statement-breakpoint
CREATE INDEX "announcement_supports_performer_idx" ON "announcement_supports" ("performer_id");--> statement-breakpoint
ALTER TABLE "push_notifications" ALTER COLUMN "show_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "push_notifications" ADD COLUMN "notice_id" uuid REFERENCES "show_notices"("id") ON DELETE cascade;--> statement-breakpoint
CREATE INDEX "push_notifications_notice_idx" ON "push_notifications" ("notice_id");
--> statement-breakpoint
ALTER TABLE "push_notifications" DROP CONSTRAINT "push_notifications_kind_check";--> statement-breakpoint
ALTER TABLE "push_notifications" ADD CONSTRAINT "push_notifications_kind_check" CHECK ("kind" IN ('sale_soon', 'show_changed', 'show_cancelled', 'notice', 'notices'));--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "last_digest_day" date;
