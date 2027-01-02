ALTER TABLE "user_preferences" ADD COLUMN "quiet_start" time DEFAULT '22:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "quiet_end" time DEFAULT '08:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "follow_alerts" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "seen_artist_alerts" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "presale_programs" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "shows" ADD COLUMN "alerts_muted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_reminders" ADD COLUMN "minutes_before" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_reminders" ADD CONSTRAINT "sale_reminders_minutes_check" CHECK ("minutes_before" IN (15, 60, 1440));--> statement-breakpoint
ALTER TABLE "performance_sales" ADD COLUMN "moved_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "performance_sales" ADD COLUMN "moved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_venue_follows" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_performer_follows" ADD COLUMN "active" boolean DEFAULT true NOT NULL;
