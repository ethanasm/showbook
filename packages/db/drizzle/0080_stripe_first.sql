ALTER TABLE "user_subscriptions" ADD COLUMN "refunded_ids" text[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE "user_subscriptions" ADD COLUMN "untold_since" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "user_subscriptions" ADD COLUMN "telling_until" timestamp with time zone;
