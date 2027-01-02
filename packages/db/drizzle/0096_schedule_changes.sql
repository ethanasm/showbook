CREATE TABLE "show_changes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "show_id" uuid NOT NULL REFERENCES "shows"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "source" text NOT NULL,
  "from_status" text NOT NULL,
  "from_date" date,
  "from_time" time,
  "from_venue_id" uuid,
  "from_venue_name" text,
  "to_date" date,
  "to_time" time,
  "to_venue_id" uuid,
  "time_zone" text,
  "checked_at" timestamp with time zone NOT NULL,
  "pass_restored" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "seen_at" timestamp with time zone,
  CONSTRAINT "show_changes_kind_check" CHECK ("kind" IN ('moved', 'postponed', 'cancelled', 'venue')),
  CONSTRAINT "show_changes_source_check" CHECK ("source" IN ('seller', 'email'))
);--> statement-breakpoint
CREATE INDEX "show_changes_show_idx" ON "show_changes" ("show_id", "created_at");--> statement-breakpoint
CREATE TABLE "show_schedules" (
  "show_id" uuid PRIMARY KEY NOT NULL REFERENCES "shows"("id") ON DELETE cascade,
  "for_date" date,
  "status" text DEFAULT 'scheduled' NOT NULL,
  "start_time" time,
  "time_zone" text,
  "refund_date" date,
  "refund_time" time,
  "refund_zone" text,
  "refund_at" timestamp with time zone,
  "refund_replaced" boolean DEFAULT false NOT NULL,
  "refund_url" text,
  "refund_reminder" boolean DEFAULT false NOT NULL,
  "delivery_date" date,
  "calendar_sequence" integer,
  "calendar_hash" text,
  "calendar_changed_at" timestamp with time zone,
  CONSTRAINT "show_schedules_status_check" CHECK ("status" IN ('scheduled', 'postponed', 'cancelled'))
);--> statement-breakpoint
CREATE TABLE "calendar_feeds" (
  "user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "token" text NOT NULL UNIQUE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
-- Whoever has a token can read that person's calendar. Migration 0027 made this
-- role, but a server restored from a dump doesn't have it: a dump has no roles.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'showbook_query') THEN
    REVOKE ALL ON "calendar_feeds" FROM showbook_query;
  END IF;
END
$$;--> statement-breakpoint
ALTER TABLE "performances" ADD COLUMN "source_venue_id" text;--> statement-breakpoint
ALTER TABLE "push_notifications" DROP CONSTRAINT "push_notifications_kind_check";--> statement-breakpoint
ALTER TABLE "push_notifications" ADD CONSTRAINT "push_notifications_kind_check" CHECK ("kind" IN ('sale_soon', 'show_changed', 'show_cancelled', 'notice', 'notices', 'refund_soon', 'delivery_check'));
