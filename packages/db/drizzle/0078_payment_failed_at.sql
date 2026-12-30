-- Replaces grace_until: a failed payment gets no extra time any more. The old column
-- stays until nothing deployed reads it, so a later migration has to drop it.
ALTER TABLE "user_subscriptions" ADD COLUMN "payment_failed_at" timestamp with time zone;
