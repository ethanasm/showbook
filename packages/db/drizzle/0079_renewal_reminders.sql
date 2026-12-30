-- grace_until: nothing has read it since 0078.
ALTER TABLE "user_subscriptions" DROP COLUMN "grace_until";
--> statement-breakpoint
ALTER TABLE "user_subscriptions" ADD COLUMN "reminded_for" timestamp with time zone;
